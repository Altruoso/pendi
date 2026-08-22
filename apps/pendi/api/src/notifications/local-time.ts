import type { OnboardingProfile } from '@pendi/types';

/**
 * Placing a user in their own wall clock. Every scheduled notification asks "is
 * it the middle of their night?" through here — two senders disagreeing about a
 * waking band is how a 3am push happens.
 */

/** Waking band used when a profile carries none — conservative on both ends. */
export const DEFAULT_WAKE_MIN = 9 * 60;
export const DEFAULT_SLEEP_MIN = 21 * 60;

/** A band narrower than this is widened: a caller sweeping on a coarse cadence
 *  could otherwise have no tick inside a hair-thin band and hold forever. */
export const MIN_BAND_MIN = 90;

export type Zone =
  | { kind: 'iana'; id: string }
  | { kind: 'offset'; minutes: number }
  | null;

/** `known: false` means we could not place them in time, and `date`/`minutes`
 *  are plain UTC. */
export interface LocalClock {
  known: boolean;
  date: string;
  minutes: number;
}

/** Best source first. The longitude fallback is DST-naive and up to an hour
 *  off, which is fine for a question this coarse. */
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

/** Is `nowMin` inside `[wakeMin, sleepMin)`, wrapping midnight for a
 *  past-midnight bedtime? */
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
 * May we deliver to this user right now? An unknown zone is NEVER: no UTC window
 * is daytime everywhere (13:00-17:00 UTC is 01:00-05:00 in New Zealand), and
 * since the queues are durable and the app re-registers its zone on every
 * launch, holding costs a delay while guessing costs a 3am wake-up.
 */
export function isSendableNow(
  clock: LocalClock,
  profile: OnboardingProfile | null,
): boolean {
  if (!clock.known) return false;
  const { wake, sleep } = bandOf(profile);
  return isInWakingBand(clock.minutes, wake, sleep);
}

/** The user's effective waking band, widened to {@link MIN_BAND_MIN} so a
 *  coarse cron can always land inside it. */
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
 *  USER'S ZONE. */
export function localMinutesSinceEpoch(c: LocalClock): number {
  return Date.parse(`${c.date}T00:00:00Z`) / 60_000 + c.minutes;
}

/**
 * The real UTC instant at which a WALL-CLOCK time falls in a user's zone.
 *
 * The engine stamps plan blocks with `isoAt`, which renders a local time as
 * `2026-07-20T14:00:00Z` — the `Z` is a lie of convenience, harmless while every
 * consumer reads the literal `HH:MM` straight back out. Anything that has to
 * FIRE at that time must resolve it here rather than `Date.parse` it, or a Los
 * Angeles user's 14:00 block pushes at 07:00 their time.
 *
 * An IANA offset has no closed form, so the guess is iterated and then VERIFIED
 * rather than trusted: a wall clock the spring-forward skips has no answer at
 * all, and naive iteration oscillates there and returns an instant EARLIER than
 * asked. Late by up to the gap is fine; early is how you wake someone at 01:45.
 *
 * Null when the zone is unusable — the caller must hold rather than guess,
 * exactly as {@link isSendableNow} does.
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

  // Did not settle: the requested wall clock does not exist (a DST gap). Bisect
  // for the FIRST instant that reads at or after it. Local time advances with
  // UTC, so "reads >= wanted" is monotonic and the bracket is exact; a forward
  // walk from `wanted` is not, because `wanted` is an as-if-UTC value whose own
  // readback already satisfies the test in most zones. Bracket ±26h, wider than
  // any real offset.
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
 * Is `now` in a LATER waking period than the last delivery? One per waking
 * period, deliberately not per calendar date: with a past-midnight bedtime (wake
 * 22:00, sleep 06:00) the date rolls in the MIDDLE of the band, so a date
 * comparison would reset the cap at midnight and deliver twice in one evening.
 *
 * A longitude-derived zone is DST-naive, so at a DST edge the boundary can sit
 * an hour off — bounded, and resolved the moment a real IANA zone arrives.
 */
export function isNewWakingPeriod(
  zone: Zone,
  clock: LocalClock,
  profile: OnboardingProfile | null,
  lastSentMs: number,
): boolean {
  const { wake } = bandOf(profile);
  const nowLocal = localMinutesSinceEpoch(clock);
  const midnight = nowLocal - clock.minutes;
  const start =
    clock.minutes >= wake ? midnight + wake : midnight - 1440 + wake;
  const lastClock = localClock(zone, lastSentMs);
  if (!lastClock.known) return true; // cannot place it; don't block forever
  return localMinutesSinceEpoch(lastClock) < start;
}
