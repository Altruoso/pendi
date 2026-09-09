// Which day it is for the person, which is not the same as which day it is.
//
// A bot runs on a server somewhere. The person is elsewhere. Every "today" in
// this package therefore has to be computed in THEIR zone, or a tracker tap at
// 11pm lands on tomorrow and their week quietly reads wrong. That is a wrong
// answer, not a cosmetic one (docs/BOT.md § "Logging a tracker").
//
// No date library. `Intl` is in every runtime we target and already carries the
// zone database; adding a dependency to format nine characters would be a poor
// trade for a package meant to be embedded.

import type { ClientClock } from "@pendi/types";

/**
 * Today, as `YYYY-MM-DD`, in `timezone`.
 *
 * `en-CA` because its short date format IS ISO order — this is the standard
 * trick, and it avoids assembling the string from `formatToParts` by hand.
 * An unknown zone throws inside `Intl`, so a bad stored value falls back to UTC
 * rather than taking a command down.
 */
export function today(timezone?: string, now: Date = new Date()): string {
  if (!timezone) return utcToday(now);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
  } catch {
    return utcToday(now);
  }
}

function utcToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(now);
}

/**
 * The zone's offset in MINUTES, in the sign convention
 * `Date.prototype.getTimezoneOffset()` uses — **positive WEST of UTC**
 * (`Asia/Kolkata` is `-330`, not `+330`).
 *
 * This is the conversion `LogTrackerRequest.tz` needs, and it is the one place
 * a bot holding an IANA string can go wrong in two different directions at
 * once: passing the zone name (wrong type), or flipping the sign (wrong day,
 * half the time).
 *
 * **Both sides are parsed with the SAME host offset, so it cancels.**
 * Subtracting `now.getTime()` instead of the UTC wall clock silently adds the
 * BOT HOST's own offset to every answer — correct only on a UTC server, and
 * wrong everywhere a developer runs it. Copied verbatim from docs/BOT.md, where
 * it was verified across `Asia/Kolkata` (-330), `America/New_York` (+240),
 * `Europe/London` (-60), `UTC` (0) and `Australia/Sydney` (-600) from hosts in
 * two different zones.
 */
export function offsetMinutesFor(zone: string, at: Date = new Date()): number {
  const wall = new Date(at.toLocaleString("en-US", { timeZone: zone }));
  const utc = new Date(at.toLocaleString("en-US", { timeZone: "UTC" }));
  const minutes = Math.round((wall.getTime() - utc.getTime()) / 60000);
  // Negated, but never as `-0`: UTC and every zone on it would otherwise return
  // negative zero, which is `==` to 0 and NOT `Object.is` to it — a difference
  // that shows up in a test or a strict comparison long after the arithmetic
  // stopped being the suspect. The value is unchanged; only the sign of zero is.
  return minutes === 0 ? 0 : -minutes;
}

/**
 * Minutes since local midnight, or undefined without a zone.
 *
 * `generateDayPlan` takes this as `nowMin` so a regenerated plan never suggests
 * something for a time that has already passed. Undefined is a real answer: a
 * caller with no zone must not pass a confidently-wrong number.
 */
export function nowMinutes(
  timezone?: string,
  now: Date = new Date(),
): number | undefined {
  if (!timezone) return undefined;
  try {
    const hhmm = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now);
    const [h, m] = hhmm.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return undefined;
    // 24:00 is a legal en-GB rendering of midnight in some ICU versions.
    return (h % 24) * 60 + m;
  } catch {
    return undefined;
  }
}

/**
 * The person's wall clock, for a request that carries one, or undefined when no
 * zone resolved.
 *
 * Undefined is a real answer and the right one: absent, the receiver falls back
 * to the zone it holds for that user, which beats stamping the request with the
 * clock of whichever host the bot happens to run on.
 */
export function clientClock(
  timezone?: string,
  now: Date = new Date(),
): ClientClock | undefined {
  const minutes = nowMinutes(timezone, now);
  if (!timezone || minutes === undefined) return undefined;
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return {
    localTime: `${today(timezone, now)} ${hh}:${mm}`,
    weekday: new Intl.DateTimeFormat("en", {
      timeZone: timezone,
      weekday: "long",
    }).format(now),
    timezone,
  };
}

/** `HH:MM` for an instant in a zone — how a plan block's ISO datetime becomes
 *  something readable in a chat message. */
export function clockAt(iso: string, timezone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone ?? "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  }
}

/**
 * The zone to use, and whether we had to guess.
 *
 * The chain is link → profile → UTC (docs/BOT.md § "Linking an account"). The
 * second return value is what lets the session say so ONCE, gently, rather than
 * either staying silent about a real inaccuracy or repeating itself every
 * command.
 */
export function resolveZone(
  linkZone: string | undefined,
  profileZone: string | undefined,
): { timezone: string; guessed: boolean } {
  if (linkZone) return { timezone: linkZone, guessed: false };
  if (profileZone) return { timezone: profileZone, guessed: false };
  return { timezone: "UTC", guessed: true };
}

/** Add days to a `YYYY-MM-DD` without touching a timezone — pure calendar
 *  arithmetic on the date itself, via UTC so no local offset can shift it. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
