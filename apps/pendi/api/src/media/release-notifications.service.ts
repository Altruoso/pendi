import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  DeviceTokenRepository,
  ProfileRepository,
  type ReleaseNoticeInput,
  type ReleaseNoticeRow,
} from '@pendi/data';
import type { MediaRelease, OnboardingProfile } from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  MediaReleaseRepository,
  ReleaseNoticeRepository,
  TrackedMediaRepository,
} from './media.repository';

/** How far back the ENQUEUE pass looks for releases whose `releaseAt` just
 *  passed. This window only has to be wide enough to notice a release once
 *  (a missed tick, a restart); it is NOT load-bearing for delivery, because a
 *  noticed release becomes a durable queue row that waits as long as it needs
 *  to. That separation is the point: the earlier design re-discovered releases
 *  every sweep, so an overnight quiet-hours hold could outlive the window and
 *  drop a release silently. */
const LOOKBACK_MS = 12 * 60 * 60 * 1000;

/** Cross-replica per-sweep tick lock TTL. Released in a `finally`, so this is
 *  only the crash backstop, not the normal path. */
const TICK_TTL_SEC = 55 * 60;
const TICK_KEY = 'media:release:sweep:tick';

/** Waking band used when a profile carries no wake/sleep (or none at all).
 *  Conservative on both ends: better late than 6am. */
const DEFAULT_WAKE_MIN = 9 * 60;
const DEFAULT_SLEEP_MIN = 21 * 60;

/** The cron fires on the hour, so a band narrower than this could contain no
 *  sweep at all and hold forever. Widen a hair-thin band instead of silently
 *  never delivering. */
const MIN_BAND_MIN = 90;

/** How many pending notices one sweep will look at. */
const PENDING_PAGE = 5000;

/** Parking horizon for a healthy wait (wrong time of day) — back on the
 *  work-list in time for the next sweep. */
const RETRY_SOON_MS = 45 * 60 * 1000;

/** Backoff for rows that could not be delivered at all (no device, no zone):
 *  1h, 2h, 4h … capped, so they stop crowding the head of the queue. */
const RETRY_BACKOFF_BASE_MS = 60 * 60 * 1000;
const RETRY_BACKOFF_MAX_MS = 12 * 60 * 60 * 1000;

/**
 * New-release notifications for media the user explicitly tracks. Opt-IN (the
 * `mediaReleases` pref defaults false and is invited in context from the
 * Playlist), delivered as an availability roll-up: AT MOST ONE calm push per
 * user per LOCAL DAY, anchored to the first sweep after their local wake time.
 * Never per-episode spam, never any "you're behind" framing.
 *
 * The sweep is two passes over a DURABLE QUEUE (`release_notice`), not a
 * re-scan:
 *
 *  1. ENQUEUE — releases whose `releaseAt` fell inside the lookback are matched
 *     to the users tracking them (one batched, index-usable reverse lookup) and
 *     written as `pending` rows on a natural composite id
 *     (user + provider + externalId + stable release key), so re-noticing the
 *     same release is a no-op. Skips: completed titles, episodes already
 *     watched, releases that predate the user's tracking (no onboarding
 *     backfill blast), imprecise provider placeholder dates, and users who have
 *     the category switched off.
 *  2. DELIVER — pending rows are grouped per user and sent when that user's
 *     local clock says it is a decent hour, at most one roll-up per local day.
 *     Rows flip to `sent` ONLY on a real delivery (`delivered > 0`); a hold, a
 *     device-less account, or a total transport failure leaves them pending for
 *     a later sweep. A daily prune keeps undeliverable news from piling up.
 *
 * State lives in SurrealDB, never the cache: CacheService returns null on any
 * Valkey error, drops failed writes, and degrades to a per-process Map when
 * VALKEY_URL is unset — cache-held markers would mean duplicate pushes from
 * every replica and a full re-broadcast after any blip. Valkey is used for the
 * cross-replica TICK LOCK only, exactly as the billing reminders do.
 */
@Injectable()
export class ReleaseNotificationsService {
  private readonly log = new Logger(ReleaseNotificationsService.name);
  /** In-process re-entrancy guard (mirrors ReleaseSyncService): a sweep that
   *  overruns the hour must not be joined by the next cron tick in THIS
   *  process, which would let both read the queue before either writes. */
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
      // Pruning throws away news nobody could be told. Never silently.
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
    // Providers date year-only entries as Dec 31 placeholders; announcing one as
    // a release would be plainly wrong.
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
        if (t.completedAt) continue; // they've finished this title
        if (epNo != null && t.watchedEpisodes.includes(epNo)) continue; // already seen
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
      // The page is full, so somebody behind it is not being read at all.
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

    // Rows that could not go out this sweep get parked rather than left at the
    // head of the ordering: `soon` for healthy waits (wrong time of day),
    // backoff for genuinely stuck ones (no device, no resolvable zone).
    const parkSoon: ReleaseNoticeRow[] = [];
    const parkStuck: ReleaseNoticeRow[] = [];
    const drop: ReleaseNoticeRow[] = [];
    let sent = 0;
    let zonelessUsers = 0;

    for (const userId of userIds) {
      const rows = perUser.get(userId) as ReleaseNoticeRow[];
      // One profile read per user per sweep (never per release).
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
      // it; otherwise back the rows off so a device-less account cannot squat at
      // the head of the work-list forever.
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
      // These will be pruned as stale in a week if no device ever reports a
      // zone, so it must be visible rather than a silent loss. Devices
      // registered before the timezone field shipped carry none until their
      // next app launch, which re-registers.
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

// ── Time resolution (unit-tested directly) ───────────────────────────────────

/** A resolved wall clock source: a real IANA zone, a coarse fixed offset
 *  derived from longitude, or nothing at all. */
export type Zone =
  | { kind: 'iana'; id: string }
  | { kind: 'offset'; minutes: number }
  | null;

/** A user's local calendar date + minutes-of-day. `known: false` means we could
 *  not place them in time and the values are plain UTC. */
export interface LocalClock {
  known: boolean;
  date: string;
  minutes: number;
}

/**
 * Where a user's wall clock comes from, best source first:
 *  1. the profile location's IANA `timezone` — only populated on the Open-Meteo
 *     geocoding path, so absent for most users on a Google-Places deployment;
 *  2. the most recent device's IANA zone, captured at push registration — the
 *     reliable source, and the reason that field exists;
 *  3. a coarse offset from the location's longitude (Google DOES return
 *     coordinates). DST-naive and up to about an hour off, which is fine for a
 *     question as coarse as "is it the middle of their night".
 */
export function resolveZone(
  profile: OnboardingProfile | null,
  deviceZone?: string,
): Zone {
  const tz = profile?.location?.timezone;
  if (tz) return { kind: 'iana', id: tz };
  if (deviceZone) return { kind: 'iana', id: deviceZone };
  const lon = profile?.location?.lon;
  if (typeof lon === 'number' && Number.isFinite(lon)) {
    const hours = Math.max(-12, Math.min(14, Math.round(lon / 15)));
    return { kind: 'offset', minutes: hours * 60 };
  }
  return null;
}

/** The user's local date + minutes-of-day. With no usable zone we return UTC
 *  flagged `known: false`, so the caller applies the fail-closed band. */
export function localClock(zone: Zone, now: number): LocalClock {
  if (zone?.kind === 'iana') {
    const parts = intlParts(zone.id, now);
    // An unusable zone id must not silently become "send now".
    return parts
      ? { known: true, ...parts }
      : { known: false, ...utcParts(now) };
  }
  if (zone?.kind === 'offset') {
    return { known: true, ...utcParts(now + zone.minutes * 60_000) };
  }
  return { known: false, ...utcParts(now) };
}

function utcParts(ms: number): { date: string; minutes: number } {
  const d = new Date(ms);
  return {
    date: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function intlParts(
  timeZone: string,
  now: number,
): { date: string; minutes: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(now));
    const at = (type: string) => parts.find((p) => p.type === type)?.value;
    const [y, mo, d, h, mi] = [
      at('year'),
      at('month'),
      at('day'),
      at('hour'),
      at('minute'),
    ];
    if (!y || !mo || !d || h == null || mi == null) return null;
    // Some ICU versions render midnight as "24" under hour12:false.
    const hour = Number(h) % 24;
    const minute = Number(mi);
    if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
    return { date: `${y}-${mo}-${d}`, minutes: hour * 60 + minute };
  } catch {
    return null;
  }
}

/** Is `nowMin` inside the waking band `[wakeMin, sleepMin)` (wrapping midnight
 *  when sleep is earlier than wake, i.e. a past-midnight bedtime)? */
export function isInWakingBand(
  nowMin: number,
  wakeMin: number,
  sleepMin: number,
): boolean {
  if (wakeMin === sleepMin) return true; // no meaningful band; never hold forever
  return wakeMin < sleepMin
    ? nowMin >= wakeMin && nowMin < sleepMin
    : nowMin >= wakeMin || nowMin < sleepMin;
}

/**
 * May we deliver to this user right now? Known zone → only inside their waking
 * band, so the daily roll-up lands on the first sweep after they wake.
 *
 * Unknown zone → NEVER. There is no UTC window that is daytime everywhere
 * (zones span the full 24h), so any "safe band" is somebody's small hours: a
 * 13:00-17:00 UTC band, for instance, is 01:00-05:00 in New Zealand. Since the
 * queue is durable and the app re-registers its zone on every launch, holding
 * costs a delay and nothing else, while guessing costs a 3am wake-up. Hold.
 */
export function isSendableNow(
  clock: LocalClock,
  profile: OnboardingProfile | null,
): boolean {
  if (!clock.known) return false;
  const { wake, sleep } = bandOf(profile);
  return isInWakingBand(clock.minutes, wake, sleep);
}

/** The user's effective waking band, widened so an on-the-hour cron can always
 *  land inside it (a 09:10-09:50 band contains no sweep and would hold rows
 *  until they were pruned). */
export function bandOf(profile: OnboardingProfile | null): {
  wake: number;
  sleep: number;
} {
  const wake = profile?.wake ? clockToMinutes(profile.wake) : DEFAULT_WAKE_MIN;
  const rawSleep = profile?.sleep
    ? clockToMinutes(profile.sleep)
    : DEFAULT_SLEEP_MIN;
  const width = (rawSleep - wake + 1440) % 1440;
  if (width !== 0 && width < MIN_BAND_MIN) {
    return { wake, sleep: (wake + MIN_BAND_MIN) % 1440 };
  }
  return { wake, sleep: rawSleep };
}

/** A local clock as one comparable number: minutes since the epoch IN THE
 *  USER'S ZONE. Lets two instants be compared on the user's own calendar. */
function localMinutesSinceEpoch(c: LocalClock): number {
  return Date.parse(`${c.date}T00:00:00Z`) / 60_000 + c.minutes;
}

/**
 * Is `now` in a LATER waking period than the last delivery? The cap is
 * "one roll-up per waking period", deliberately not "per calendar date": with a
 * past-midnight bedtime (wake 22:00, sleep 06:00) the date rolls in the MIDDLE
 * of the band, so a date comparison would reset the cap at midnight and deliver
 * twice in a single evening.
 *
 * Caveat: for a longitude-derived (DST-naive) zone the boundary can sit up to an
 * hour off, which at a DST edge may let a second roll-up through or delay one by
 * a day. Bounded and rare, and it resolves the moment a real IANA zone arrives.
 */
export function isNewWakingPeriod(
  zone: Zone,
  clock: LocalClock,
  profile: OnboardingProfile | null,
  lastSentMs: number,
): boolean {
  const { wake } = bandOf(profile);
  const nowLocal = localMinutesSinceEpoch(clock);
  // Start of the waking period we are currently in.
  const midnight = nowLocal - clock.minutes;
  const start =
    clock.minutes >= wake ? midnight + wake : midnight - 1440 + wake;
  const lastClock = localClock(zone, lastSentMs);
  if (!lastClock.known) return true; // cannot place it; don't block forever
  return localMinutesSinceEpoch(lastClock) < start;
}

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

// ── Release identity + copy (unit-tested directly) ───────────────────────────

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

/** "HH:MM" → minutes of day. */
export function clockToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * The episode number a label names. Handles both provider dialects: absolute
 * ("Ep 5", "Chapter 112") and the season/episode form TMDB and TVmaze emit
 * ("S1E5" → 5). The season form assumes `watchedEpisodes` numbers episodes the
 * way the user's list does; matching on the episode component is what makes the
 * already-watched skip work at all for the primary TV providers, where it was
 * previously inert.
 */
export function releasedEpisodeNumber(label: string): number | null {
  const t = label.trim();
  const abs = /^(?:ep|episode|ch|chapter)\s*(\d+)$/i.exec(t);
  if (abs) return Number(abs[1]);
  const se = /^s\d{1,2}\s*e(\d{1,3})$/i.exec(t);
  return se ? Number(se[1]) : null;
}

/**
 * A STABLE identity for one release event, used as the queue's dedupe key.
 * Never the human label: IGDB bakes a mutable date string into it
 * ("Release (Dec 4, 2026)"), so a refined date would read as a brand new
 * release and re-notify for the same game. Episodes key on their number;
 * everything else keys on the single "it's out" event per title.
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
 * Build the ONE roll-up push covering everything owed to a user. Warm,
 * availability-framed, kind-neutral (a movie and a game are not "shows"), and
 * with no temporal claim — the queue can carry a release past midnight, so
 * "today" would sometimes be a lie. Counts distinct TITLES, so a double-episode
 * drop stays singular and grammatical.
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
