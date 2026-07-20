import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ProfileRepository } from '@pendi/data';
import type { MediaRelease, OnboardingProfile } from '@pendi/types';
import { CacheService } from '../cache/cache.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from './media.repository';

/** How far back each sweep looks for releases whose `releaseAt` has passed.
 *  Deliberately generous (not a tight watermark): a release stays discoverable
 *  for this long so a restart, a skipped hourly tick, or a quiet-hours deferral
 *  can't drop it. The durable per-user-per-release marker (below) is what
 *  actually prevents a double-send, so re-scanning the same window is free. */
const LOOKBACK_MS = 12 * 60 * 60 * 1000;

/** TTL on the durable "already told this user about this release" marker. Longer
 *  than the sync horizon (~14 days) so a marker never expires while its release
 *  is still inside the lookback window. */
const SENT_TTL_SEC = 30 * 24 * 60 * 60;

/** Cross-replica per-sweep tick lock TTL (just under an hour). */
const TICK_TTL_SEC = 55 * 60;

/**
 * New-release notifications for media the user explicitly tracks. Tracking a
 * title IS the wish to know when new episodes/releases land, so this rides that
 * consent — but only as an availability roll-up: ONE calm push per user per
 * sweep ("Fresh today…" / "2 of your shows have something new today"), never
 * per-episode spam and never any "you're behind" framing.
 *
 * Sweep design:
 *  - Trigger is a release's `releaseAt` PASSING, not the row's creation
 *    (ReleaseSyncService fills `media_release` ~14 days ahead hourly). Each
 *    hourly sweep looks at releases with `releaseAt` in `(now - LOOKBACK, now]`.
 *  - Reverse lookup: `TrackedMediaRepository.usersTracking` maps each release's
 *    (provider, externalId) to the users tracking it (batched, one query).
 *  - Dedupe is durable + per user per release
 *    (`media:release:sent:<user>:<provider>:<externalId>:<label>`), written only
 *    AFTER a successful send, so a hiccup retries next hour and a restart never
 *    double-sends. This is why the window is a generous lookback and not a
 *    watermark: a quiet-hours deferral or downtime simply re-appears next sweep,
 *    and the marker is the memory.
 *  - Batching: releases are grouped per user, then ONE push covers everything
 *    new for that user, with a stable `collapseKey` so the OS collapses repeats.
 *  - A `setNx` tick lock stops two API replicas from both sweeping the same hour
 *    (mirrors the billing reminder template).
 */
@Injectable()
export class ReleaseNotificationsService {
  private readonly log = new Logger(ReleaseNotificationsService.name);

  constructor(
    private readonly releases: MediaReleaseRepository,
    private readonly tracked: TrackedMediaRepository,
    private readonly profiles: ProfileRepository,
    private readonly notifications: NotificationsService,
    private readonly cache: CacheService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep(now: number = Date.now()): Promise<void> {
    // Only one replica runs a given hour's sweep; the durable markers make a
    // missed tick harmless (next hour re-scans the same window).
    const won = await this.cache.setNx(
      'media:release:sweep:tick',
      '1',
      TICK_TTL_SEC,
    );
    if (!won) return;

    const { fromIso, toIso } = sweepWindow(now, LOOKBACK_MS);
    let releases: MediaRelease[];
    try {
      releases = await this.releases.inRange(fromIso, toIso);
    } catch (err) {
      this.log.warn(`Release sweep query failed: ${(err as Error).message}`);
      return;
    }
    if (!releases.length) return;

    // One reverse-lookup for the whole window.
    const keys = uniqueBy(releases, (r) => `${r.provider}:${r.externalId}`).map(
      (r) => ({ provider: r.provider, externalId: r.externalId }),
    );
    const trackers = await this.tracked
      .usersTracking(keys)
      .catch(() => new Map());

    // Group the releases each user should hear about, applying the cheap skips
    // (completed row, already-watched episode) and the durable dedupe.
    const perUser = new Map<string, MediaRelease[]>();
    for (const release of releases) {
      const key = `${release.provider}:${release.externalId}`;
      const epNo = releasedEpisodeNumber(release.label);
      for (const t of trackers.get(key) ?? []) {
        if (t.completedAt) continue; // they've finished this title
        if (epNo != null && t.watchedEpisodes.includes(epNo)) continue; // already seen
        const sentKey = sentMarkerKey(t.userId, release);
        if (await this.cache.get(sentKey)) continue; // already told them
        const list = perUser.get(t.userId);
        if (list) list.push(release);
        else perUser.set(t.userId, [release]);
      }
    }
    if (!perUser.size) return;

    let sent = 0;
    for (const [userId, items] of perUser) {
      // Quiet hours (cheap version): if the profile carries wake/sleep times AND
      // a location timezone, hold the send when it's the middle of their night —
      // the release stays in the lookback window and re-appears next sweep, so it
      // simply arrives once they're awake. No timezone/times → send normally.
      const profile = await this.profiles.get(userId).catch(() => null);
      if (profile && isQuietHours(profile, now)) continue;

      const { title, body } = buildReleasePush(items);
      try {
        await this.notifications.notifyUser(
          userId,
          {
            title,
            body,
            data: { kind: 'mediaRelease', collapseKey: 'media-releases' },
          },
          'mediaReleases',
        );
        // Mark durably done ONLY after the push went out.
        await Promise.all(
          items.map((r) =>
            this.cache.set(sentMarkerKey(userId, r), '1', SENT_TTL_SEC),
          ),
        );
        sent += 1;
      } catch (err) {
        this.log.warn(
          `Release notify for ${userId} failed: ${(err as Error).message}`,
        );
      }
    }
    if (sent) this.log.log(`Release sweep: notified ${sent} user(s).`);
  }
}

// ── Pure helpers (unit-tested directly) ──────────────────────────────────────

/** The `(from, to]` window for a sweep running at `now`. */
export function sweepWindow(
  now: number,
  lookbackMs: number,
): { fromIso: string; toIso: string } {
  return {
    fromIso: new Date(now - lookbackMs).toISOString(),
    toIso: new Date(now).toISOString(),
  };
}

/** Durable dedupe key for "told this user about this exact release". The label
 *  is part of the media_release natural id, so it uniquely pins one episode/
 *  release day per title. */
export function sentMarkerKey(userId: string, r: MediaRelease): string {
  return `media:release:sent:${userId}:${r.provider}:${r.externalId}:${r.label}`;
}

/** The absolute episode number a label names, when it's cheaply derivable
 *  ("Ep 5" → 5, "Ch 112" → 112). Season/episode labels ("S1E5") and release-day
 *  labels ("Release") return null — we don't guess a numbering that might not
 *  match `watchedEpisodes`, we just don't skip on them. */
export function releasedEpisodeNumber(label: string): number | null {
  const m = /^(?:ep|episode|ch|chapter)\s*(\d+)/i.exec(label.trim());
  return m ? Number(m[1]) : null;
}

/** True when a release should read as an episode/chapter drop (vs a movie/game
 *  release day) — drives the singular copy. */
function isEpisodic(label: string): boolean {
  return /^(?:ep|episode|ch|chapter|s\d)/i.test(label.trim());
}

/** How one release reads in copy: "Frieren Ep 5" for episodic, "Dune" for a
 *  movie/game release day. */
function describeRelease(r: MediaRelease): string {
  return isEpisodic(r.label) ? `${r.title} ${r.label}` : r.title;
}

/** Build the ONE roll-up push for everything new for a user this sweep. Warm,
 *  availability-framed, never any catch-up pressure. */
export function buildReleasePush(items: MediaRelease[]): {
  title: string;
  body: string;
} {
  if (items.length === 1) {
    return {
      title: `Fresh today: ${describeRelease(items[0])}`,
      body: "It's waiting whenever you want it.",
    };
  }
  const titles = uniqueBy(items, (r) => r.title).map((r) => r.title);
  const preview =
    titles.length <= 3
      ? joinWithAnd(titles)
      : `${titles.slice(0, 2).join(', ')} and more`;
  return {
    title: `${items.length} of your shows have something new today`,
    body: `${preview} are waiting whenever you want them.`,
  };
}

function joinWithAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "HH:MM" → minutes of day. */
export function clockToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Is `nowMin` inside the sleep window `[sleepMin, wakeMin)` (wrapping midnight
 *  when sleep is later than wake)? */
export function isInSleepWindow(
  nowMin: number,
  wakeMin: number,
  sleepMin: number,
): boolean {
  if (sleepMin === wakeMin) return false;
  return sleepMin < wakeMin
    ? nowMin >= sleepMin && nowMin < wakeMin
    : nowMin >= sleepMin || nowMin < wakeMin;
}

/** Local minutes-of-day in a timezone at `now` (Intl, no engine dependency for
 *  wall-clock minutes). Returns null when the zone id is unusable. */
export function localMinutesInTz(tz: string, now: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(now));
    const h = Number(parts.find((p) => p.type === 'hour')?.value);
    const m = Number(parts.find((p) => p.type === 'minute')?.value);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return (h % 24) * 60 + m;
  } catch {
    return null;
  }
}

/** Quiet-hours guard: only defers when we can locate the user in time (wake +
 *  sleep + a resolvable timezone). Anything missing → not quiet → send. */
export function isQuietHours(profile: OnboardingProfile, now: number): boolean {
  const tz = profile.location?.timezone;
  if (!tz || !profile.wake || !profile.sleep) return false;
  const nowMin = localMinutesInTz(tz, now);
  if (nowMin == null) return false;
  return isInSleepWindow(
    nowMin,
    clockToMinutes(profile.wake),
    clockToMinutes(profile.sleep),
  );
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
