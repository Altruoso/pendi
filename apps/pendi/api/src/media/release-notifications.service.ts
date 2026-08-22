import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  DeviceTokenRepository,
  ProfileRepository,
  type ReleaseNoticeInput,
  type ReleaseNoticeRow,
} from '@pendi/data';
import type { MediaRelease } from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import {
  bandOf,
  isNewWakingPeriod,
  isSendableNow,
  localClock,
  resolveZone,
  type LocalClock,
  type Zone,
} from '../notifications/local-time';
import { NotificationsService } from '../notifications/notifications.service';
import {
  MediaReleaseRepository,
  ReleaseNoticeRepository,
  TrackedMediaRepository,
} from './media.repository';

/** How far back the ENQUEUE pass looks for releases whose `releaseAt` just
 *  passed. Wide enough to notice a release once across a missed tick or a
 *  restart, and no wider: delivery does not depend on it, because a noticed
 *  release becomes a durable queue row that waits as long as it needs to. */
const LOOKBACK_MS = 12 * 60 * 60 * 1000;

/** Cross-replica per-sweep tick lock TTL — released in a `finally`, so this is
 *  only the crash backstop. */
const TICK_TTL_SEC = 55 * 60;
const TICK_KEY = 'media:release:sweep:tick';

const PENDING_PAGE = 5000;

/** Parking horizon for a healthy wait (wrong time of day) — back on the
 *  work-list in time for the next sweep. */
const RETRY_SOON_MS = 45 * 60 * 1000;

/** Backoff for rows that could not be delivered at all (no device, no zone):
 *  1h, 2h, 4h … capped, so they stop crowding the head of the queue. */
const RETRY_BACKOFF_BASE_MS = 60 * 60 * 1000;
const RETRY_BACKOFF_MAX_MS = 12 * 60 * 60 * 1000;

/**
 * New-release notifications for media the user explicitly tracks — opt-IN, and
 * delivered as an availability roll-up: at most one calm push per user per
 * waking period, never per-episode (docs/NOTIFICATIONS.md § "A category is a
 * thing a person can silence on its own").
 *
 * Two passes over the durable `release_notice` queue rather than a re-scan:
 * ENQUEUE owes a noticed release to its trackers, DELIVER sends what is owed
 * at a decent local hour. That state lives in SurrealDB and never in the cache
 * — CacheService returns null on any Valkey error, drops failed writes, and
 * degrades to a per-process Map when VALKEY_URL is unset, so a cache-held
 * marker would mean duplicate pushes from every replica and a full
 * re-broadcast after any blip. Valkey carries the tick lock only.
 */
@Injectable()
export class ReleaseNotificationsService {
  private readonly log = new Logger(ReleaseNotificationsService.name);
  /** In-process re-entrancy guard: a sweep that overruns the hour must not be
   *  joined by the next tick in THIS process, which would let both read the
   *  queue before either writes. */
  private running = false;

  constructor(
    private readonly releases: MediaReleaseRepository,
    private readonly tracked: TrackedMediaRepository,
    private readonly notices: ReleaseNoticeRepository,
    private readonly profiles: ProfileRepository,
    private readonly deviceTokens: DeviceTokenRepository,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep(now: number = Date.now()): Promise<void> {
    if (this.running) return;
    // Cross-replica: only one instance runs a given hour's sweep.
    const won = await this.cache.setNx(TICK_KEY, '1', TICK_TTL_SEC);
    if (!won) return;
    this.running = true;
    try {
      await this.enqueue(now);
      await this.deliver(now);
      const dropped = await this.notices.prune().catch(() => 0);
      if (dropped) {
        this.log.warn(
          `Release sweep: pruned ${dropped} undelivered notice(s) older than a week.`,
        );
      }
    } finally {
      this.running = false;
      // Release the lock instead of leaning on the TTL, so a sweep that runs
      // long can't have the next hour's tick start beside it on another replica.
      await this.cache.del(TICK_KEY).catch(() => undefined);
    }
  }

  /** Pass 1: notice newly-live releases and owe them to their trackers. */
  private async enqueue(now: number): Promise<void> {
    const { fromIso, toIso } = sweepWindow(now, LOOKBACK_MS);
    let releases: MediaRelease[];
    try {
      releases = await this.releases.inRange(fromIso, toIso);
    } catch (err) {
      this.log.warn(`Release sweep query failed: ${(err as Error).message}`);
      return;
    }
    releases = releases.filter((r) => !isImpreciseReleaseDate(r.label));
    if (!releases.length) return;

    const keys = uniqueBy(releases, (r) => `${r.provider}:${r.externalId}`).map(
      (r) => ({ provider: r.provider, externalId: r.externalId }),
    );
    let trackers: Map<string, TrackerLike[]>;
    try {
      trackers = (await this.tracked.usersTracking(keys)) as Map<
        string,
        TrackerLike[]
      >;
    } catch (err) {
      // Never swallow this: with no trackers the whole feature goes quiet, and
      // a silent permanent death is far worse than a noisy hour.
      this.log.error(
        `Release reverse lookup failed (no notices this sweep): ${(err as Error).message}`,
      );
      return;
    }

    const candidates: ReleaseNoticeInput[] = [];
    const seenUsers = new Set<string>();
    for (const release of releases) {
      const key = `${release.provider}:${release.externalId}`;
      const epNo = releasedEpisodeNumber(release.label);
      for (const t of trackers.get(key) ?? []) {
        if (t.completedAt) continue;
        if (epNo != null && t.watchedEpisodes.includes(epNo)) continue;
        // Tracking a title is forward-looking consent. Anything that aired
        // before they added it is a back catalogue they chose knowingly, so
        // bulk-tracking during onboarding never fires a backfill push.
        if (t.addedAt && t.addedAt > release.releaseAt) continue;
        seenUsers.add(t.userId);
        candidates.push({
          user: t.userId,
          provider: release.provider,
          externalId: release.externalId,
          releaseKey: releaseKeyOf(release),
          title: release.title,
          label: release.label,
          releaseAt: release.releaseAt,
        });
      }
    }
    if (!candidates.length) return;

    // Respect the opt-in BEFORE queueing, so a user who never wants these never
    // accumulates rows waiting to be pruned.
    const optedIn = new Set<string>();
    for (const userId of seenUsers) {
      const prefs = await this.notifications.getPrefs(userId).catch(() => null);
      if (prefs?.mediaReleases) optedIn.add(userId);
    }
    const wanted = candidates.filter((c) => optedIn.has(c.user));
    if (!wanted.length) return;
    await this.notices
      .enqueueMany(wanted)
      .catch((err) =>
        this.log.warn(`Release enqueue failed: ${(err as Error).message}`),
      );
  }

  /** Pass 2: deliver what's owed, at a decent local hour, once per local day. */
  private async deliver(now: number): Promise<void> {
    let pending: ReleaseNoticeRow[];
    try {
      pending = await this.notices.listPending(PENDING_PAGE, new Date(now));
    } catch (err) {
      this.log.warn(`Release queue read failed: ${(err as Error).message}`);
      return;
    }
    if (!pending.length) return;
    if (pending.length >= PENDING_PAGE) {
      this.log.warn(
        `Release queue page saturated (${PENDING_PAGE}); some notices deferred to a later sweep.`,
      );
    }

    const perUser = new Map<string, ReleaseNoticeRow[]>();
    for (const row of pending) {
      const list = perUser.get(row.user);
      if (list) list.push(row);
      else perUser.set(row.user, [row]);
    }

    const userIds = [...perUser.keys()];
    // Batched: one query each, never per user.
    const [deviceZones, lastSentByUser] = await Promise.all([
      this.deviceTokens
        .timezonesForUsers(userIds)
        .catch(() => new Map<string, string>()),
      this.notices
        .lastSentAtForUsers(userIds)
        .catch(() => new Map<string, string>()),
    ]);

    const parkSoon: ReleaseNoticeRow[] = [];
    const parkStuck: ReleaseNoticeRow[] = [];
    const drop: ReleaseNoticeRow[] = [];
    let sent = 0;
    let zonelessUsers = 0;

    for (const userId of userIds) {
      const rows = perUser.get(userId) as ReleaseNoticeRow[];
      const profile = await this.profiles.get(userId).catch(() => null);
      const zone = resolveZone(profile, deviceZones.get(userId));
      const clock = localClock(zone, now);

      // Fail CLOSED on timing: send only inside the user's waking band, and
      // never at all until we actually know their zone.
      if (!clock.known) {
        zonelessUsers += 1;
        parkStuck.push(...rows);
        continue;
      }
      if (!isSendableNow(clock, profile)) {
        parkSoon.push(...rows);
        continue;
      }

      // Cap: one roll-up per WAKING PERIOD, not per calendar date. A
      // past-midnight bedtime (wake 22:00) crosses the date line mid-band, so a
      // date comparison would reset the cap and deliver twice in one evening.
      const last = lastSentByUser.get(userId);
      if (last && !isNewWakingPeriod(zone, clock, profile, Date.parse(last))) {
        parkSoon.push(...rows);
        continue;
      }

      // The opt-in can be revoked after enqueue; those rows are owed to nobody.
      const prefs = await this.notifications.getPrefs(userId).catch(() => null);
      if (prefs && !prefs.mediaReleases) {
        drop.push(...rows);
        continue;
      }

      const { title, body } = buildReleasePush(rows);
      const outcome = await this.notifications
        .notifyUser(
          userId,
          {
            title,
            body,
            data: {
              kind: 'mediaRelease',
              // Unique per delivery: a constant key would let a later push
              // REPLACE an unread earlier one in the shade, quietly erasing news
              // we had already marked as told.
              collapseKey: `media-releases:${clock.date}`,
            },
          },
          'mediaReleases',
        )
        .catch(() => null);

      // notifyUser resolves even when nobody was reachable, so the OUTCOME is
      // the only honest signal. Mark told only when a transport actually took
      // it, so a device-less account cannot squat at the head of the work-list.
      if (!outcome || outcome.delivered === 0) {
        parkStuck.push(...rows);
        continue;
      }
      try {
        await this.notices.markSent(rows, new Date(now).toISOString());
        sent += 1;
      } catch (err) {
        this.log.warn(
          `Release markSent for ${userId} failed (will retry): ${(err as Error).message}`,
        );
      }
    }

    await Promise.all([
      parkSoon.length
        ? this.notices
            .deferMany(
              parkSoon,
              new Date(now + RETRY_SOON_MS).toISOString(),
              false,
            )
            .catch(() => undefined)
        : undefined,
      parkStuck.length
        ? this.notices
            .deferMany(parkStuck, backoffFrom(now, parkStuck), true)
            .catch(() => undefined)
        : undefined,
      drop.length
        ? this.notices.deleteMany(drop).catch(() => undefined)
        : undefined,
    ]);

    if (sent) this.log.log(`Release sweep: notified ${sent} user(s).`);
    if (zonelessUsers) {
      // These get pruned as stale in a week if no device ever reports a zone,
      // so the hold has to be visible rather than a silent loss.
      this.log.warn(
        `Release sweep: ${zonelessUsers} user(s) held with no resolvable timezone.`,
      );
    }
  }
}

/** The subset of a tracked row the enqueue pass reads. */
interface TrackerLike {
  userId: string;
  watchedEpisodes: number[];
  completedAt?: string;
  addedAt?: string;
}

/** Anything with the identifying bits of a release (a MediaRelease or a queued
 *  notice) — the copy builders work off either. */
type ReleaseLike = { title: string; label: string };

// Re-exported from their home in `notifications/local-time.ts`, shared by every
// scheduled sender: the spec still addresses them by this path.
export {
  bandOf,
  clockToMinutes,
  isInWakingBand,
  isNewWakingPeriod,
  isSendableNow,
  localClock,
  resolveZone,
  type LocalClock,
  type Zone,
} from '../notifications/local-time';

/** Backoff parking instant for rows that could not be delivered, from the
 *  highest attempt count in the batch. */
function backoffFrom(now: number, rows: ReleaseNoticeRow[]): string {
  const attempts = Math.max(0, ...rows.map((r) => r.attempts ?? 0));
  const delay = Math.min(
    RETRY_BACKOFF_BASE_MS * 2 ** attempts,
    RETRY_BACKOFF_MAX_MS,
  );
  return new Date(now + delay).toISOString();
}

/** The `(from, to]` window for the enqueue pass at `now`. */
export function sweepWindow(
  now: number,
  lookbackMs: number,
): { fromIso: string; toIso: string } {
  return {
    fromIso: new Date(now - lookbackMs).toISOString(),
    toIso: new Date(now).toISOString(),
  };
}

/**
 * The episode number a label names, in both provider dialects: absolute
 * ("Ep 5", "Chapter 112") and the season/episode form TMDB and TVmaze emit
 * ("S1E5" → 5). Reading the episode component assumes `watchedEpisodes` numbers
 * episodes the way the user's list does.
 */
export function releasedEpisodeNumber(label: string): number | null {
  const t = label.trim();
  const abs = /^(?:ep|episode|ch|chapter)\s*(\d+)$/i.exec(t);
  if (abs) return Number(abs[1]);
  const se = /^s\d{1,2}\s*e(\d{1,3})$/i.exec(t);
  return se ? Number(se[1]) : null;
}

/**
 * A STABLE identity for one release event — the queue's dedupe key. Never the
 * human label: IGDB bakes a mutable date string into it ("Release (Dec 4,
 * 2026)"), so a refined date would read as a brand new release and re-notify
 * for the same game. Episodes key on their number; everything else on the
 * single "it's out" event per title.
 */
export function releaseKeyOf(r: ReleaseLike): string {
  const t = r.label.trim();
  const abs = /^(?:ep|episode|ch|chapter)\s*(\d+)$/i.exec(t);
  if (abs) return `ep:${Number(abs[1])}`;
  const se = /^s(\d{1,2})\s*e(\d{1,3})$/i.exec(t);
  if (se) return `s${Number(se[1])}e${Number(se[2])}`;
  return 'release';
}

/**
 * Does this label carry a provider placeholder rather than a real date? IGDB
 * dates a year-only or quarter entry as Dec 31, which would otherwise fire a
 * "it's out" push on New Year's Eve for a game that is not out.
 */
export function isImpreciseReleaseDate(label: string): boolean {
  const m = /^release\s*\((.+)\)$/i.exec(label.trim());
  if (!m) return false;
  const human = m[1].trim();
  if (/^q[1-4]\b/i.test(human)) return true; // "Q4 2026"
  // Precise dates carry a day-of-month; strip the year and look for one.
  return !/\d{1,2}/.test(human.replace(/\b\d{4}\b/g, ''));
}

/** How one release reads in copy. A friendly label rides along ("Frieren Ep 5");
 *  anything technical ("S1E5", "Release (Q4 2026)") is dropped for the bare
 *  title rather than leaked into a notification. */
function describeRelease(r: ReleaseLike): string {
  return /^(?:ep|episode|ch|chapter)\s*\d+$/i.test(r.label.trim())
    ? `${r.title} ${r.label}`
    : r.title;
}

/**
 * The ONE roll-up push covering everything owed to a user. No temporal claim —
 * the queue can carry a release past midnight, so "today" would sometimes be a
 * lie — and it counts distinct TITLES, so a double-episode drop stays singular.
 */
export function buildReleasePush(items: ReleaseLike[]): {
  title: string;
  body: string;
} {
  const distinct = uniqueBy(items, (r) => r.title);
  if (distinct.length === 1) {
    const single = items.length === 1;
    return {
      title: `Fresh for you: ${single ? describeRelease(items[0]) : distinct[0].title}`,
      body: single
        ? "It's waiting whenever you want it."
        : "There's more than one new part waiting, whenever you want it.",
    };
  }
  const titles = distinct.map((r) => r.title);
  const preview =
    titles.length <= 3
      ? joinWithAnd(titles)
      : `${titles.slice(0, 2).join(', ')} and more`;
  return {
    title: `${titles.length} things you're following have something new`,
    body: `${preview} are waiting whenever you want them.`,
  };
}

function joinWithAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function uniqueBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const k = keyOf(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}
