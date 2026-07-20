import type { OnboardingProfile } from '@pendi/types';

/**
 * Placing a user in their own wall clock, and deciding whether right now is a
 * decent hour to reach them.
 *
 * Extracted from the release sweep so every scheduled notification answers
 * "is it the middle of their night?" the same way. Two senders disagreeing
 * about a user's waking band is exactly how a 3am push happens.
 */

/** Waking band used when a profile carries no wake/sleep (or none at all).
 *  Conservative on both ends: better late than 6am. */
export const DEFAULT_WAKE_MIN = 9 * 60;
export const DEFAULT_SLEEP_MIN = 21 * 60;

/**
 * A band narrower than this is widened. A caller sweeping on a coarse cadence
 * could otherwise have no tick at all inside a hair-thin band and hold forever.
 */
export const MIN_BAND_MIN = 90;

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
 * band.
 *
 * Unknown zone → NEVER. There is no UTC window that is daytime everywhere
 * (zones span the full 24h), so any "safe band" is somebody's small hours: a
 * 13:00-17:00 UTC band, for instance, is 01:00-05:00 in New Zealand. Since the
 * queues are durable and the app re-registers its zone on every launch, holding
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

/** The user's effective waking band, widened so a coarse cron can always land
 *  inside it (a 09:10-09:50 band contains no hourly sweep and would hold rows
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

/** "HH:MM" → minutes of day. */
export function clockToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** A local clock as one comparable number: minutes since the epoch IN THE
 *  USER'S ZONE. Lets two instants be compared on the user's own calendar. */
export function localMinutesSinceEpoch(c: LocalClock): number {
  return Date.parse(`${c.date}T00:00:00Z`) / 60_000 + c.minutes;
}

/**
 * The real UTC instant at which a WALL-CLOCK time falls in a user's zone.
 *
 * This is load-bearing and easy to get catastrophically wrong. The engine
 * stamps plan blocks with `isoAt`, which renders a local time as
 * `2026-07-20T14:00:00Z` — the `Z` is a lie of convenience. Every consumer so
 * far reads the literal `HH:MM` straight back out (`minutesOfISO`), so the
 * fiction is harmless *inside* the engine. The moment something has to FIRE at
 * that time, though, treating it as UTC would push a Los Angeles user's 14:00
 * block at 07:00 their time, and a Tokyo user's at 23:00. So a block's start is
 * always resolved through here, never `Date.parse`d.
 *
 * A fixed offset is arithmetic. An IANA zone has no closed form (the offset
 * depends on the instant we are solving for), so we iterate: guess, read the
 * guess back in their zone, and correct by the error.
 *
 * For a wall-clock time that EXISTS this converges in two passes. For one that
 * does not — the hour a spring-forward skips — there is no answer, and naive
 * iteration oscillates: measured, a third pass returned 01:45 for a requested
 * 02:15 in Australia/Lord_Howe and for 02:45 in Pacific/Chatham, i.e. an
 * instant EARLIER than asked. For this feature that is the one unacceptable
 * failure: a nudge is a promise to arrive before something, and arriving
 * before the time you were told is how you wake someone at 01:45.
 *
 * So the result is verified rather than trusted. If the final guess does not
 * read back as the requested wall clock, we are in a gap, and we deliberately
 * return the FIRST instant at or after it — late by up to the gap width, never
 * early. Half-hour and 45-minute zones (Kathmandu, Chatham, Eucla, Kolkata) and
 * fall-back ambiguity all resolve normally and never reach that branch.
 *
 * Returns null when the zone is unusable — the caller must then hold rather
 * than guess, exactly as {@link isSendableNow} does.
 */
export function instantOfLocal(
  zone: Zone,
  date: string,
  minutes: number,
): number | null {
  const target = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(target)) return null;
  const wanted = target + minutes * 60_000;
  if (!zone) return null;
  if (zone.kind === 'offset') return wanted - zone.minutes * 60_000;

  const readBack = (at: number): number | null => {
    const c = localClock(zone, at);
    if (!c.known) return null;
    return Date.parse(`${c.date}T00:00:00Z`) + c.minutes * 60_000;
  };

  let guess = wanted;
  for (let i = 0; i < 3; i += 1) {
    const got = readBack(guess);
    if (got == null) return null;
    const drift = wanted - got;
    if (drift === 0) return guess;
    guess += drift;
  }

  // Did not settle: the requested wall clock does not exist (a DST gap).
  // Bisect for the FIRST instant that reads at or after it — the moment the
  // gap ends. Local time advances with UTC, so "reads >= wanted" is monotonic
  // across a gap and a bracketed search is exact; a naive forward walk from
  // `wanted` is not, because `wanted` is an as-if-UTC value rather than an
  // instant, and its own readback already satisfies the test in most zones.
  // The bracket is ±26h, wider than any real offset.
  let lo = wanted - 26 * 3_600_000;
  let hi = wanted + 26 * 3_600_000;
  if ((readBack(hi) ?? -Infinity) < wanted) return guess;
  while (hi - lo > 60_000) {
    const mid = lo + Math.floor((hi - lo) / 2);
    const reads = readBack(mid);
    if (reads == null) return guess;
    if (reads >= wanted) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Is `now` in a LATER waking period than the last delivery? The cap is
 * "one per waking period", deliberately not "per calendar date": with a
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
