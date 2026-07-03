/**
 * Small time helpers shared by schedule building (schedule.ts), per-day
 * conflict resolution (resolve-day.ts) and pursuits (pursuits.ts).
 * Minutes-domain throughout; a day's waking frame may extend past 1440 when
 * sleep crosses midnight.
 */
import type { EnergyLevel, PlanBlock, Weekday } from "@pendi/types";

export type Interval = [number, number];

export const WEEKDAY_ORDER: Weekday[] = [
  "MO",
  "TU",
  "WE",
  "TH",
  "FR",
  "SA",
  "SU",
];
// new Date().getUTCDay(): 0=Sun … 6=Sat
const BY_UTC_DAY: Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Weekday (MO…SU) of an ISO date, computed in UTC so it's deterministic. */
export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split("-").map(Number);
  return BY_UTC_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** Does a (simple) RRULE occur on `date`? Handles FREQ=DAILY and FREQ=WEEKLY;BYDAY. */
export function occursOn(rrule: string, date: string): boolean {
  const parts: Record<string, string> = {};
  for (const kv of rrule.split(";")) {
    const [k, v] = kv.split("=");
    if (k) parts[k.toUpperCase()] = v ?? "";
  }
  if (parts.FREQ === "WEEKLY") {
    const byday = (parts.BYDAY ?? "").split(",").filter(Boolean);
    return byday.length === 0 || byday.includes(weekdayOf(date));
  }
  return true; // DAILY or unknown → treat as every day
}

/** The weekdays a (simple) RRULE covers — the inverse of {@link rruleFor}. */
export function daysOfRrule(rrule: string): Weekday[] {
  const m = /BYDAY=([A-Z,]+)/.exec(rrule);
  if (!m) return [...WEEKDAY_ORDER];
  return m[1]
    .split(",")
    .filter((d): d is Weekday => (WEEKDAY_ORDER as string[]).includes(d));
}

/** RRULE string for a set of weekdays (everything → FREQ=DAILY). */
export const rruleFor = (days: Weekday[]): string =>
  days.length >= 7 || days.length === 0
    ? "FREQ=DAILY"
    : `FREQ=WEEKLY;BYDAY=${days.join(",")}`;

/** ISO date `n` days after `date` (UTC arithmetic — deterministic). */
export function addDaysISO(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Current date as ISO `yyyy-mm-dd` (system clock, UTC). The one ambient-time
 * read in the engine — every planning function takes `date` explicitly so it
 * stays deterministic; this is the convenience callers use to get "today".
 */
export const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * Current date as ISO `yyyy-mm-dd` in the USER's wall-clock zone — the anchor
 * for anything compared against a client-requested local date (the project
 * fill's refDate). `timeZone` comes from the profile's resolved location; no
 * zone falls back to the SYSTEM zone (a server container runs UTC = `today()`;
 * on-device the system zone IS the user's). en-CA formats as yyyy-mm-dd.
 */
export function todayInTz(timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date());
  } catch {
    return today(); // an invalid zone id never breaks planning
  }
}

/** Alias of {@link addDaysISO} — ISO date `n` days after `iso`. */
export const addDays = addDaysISO;

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetweenISO(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round(
    (Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000,
  );
}

/** Is [s, e) free of every interval in `ivs`? */
export const isFree = (ivs: Interval[], s: number, e: number): boolean =>
  !ivs.some(([a, b]) => s < b && a < e);

/** Do [s1, e1) and [s2, e2) overlap? */
export const overlaps = (
  s1: number,
  e1: number,
  s2: number,
  e2: number,
): boolean => s1 < e2 && s2 < e1;

/** Minutes (possibly ≥ 1440) → "HH:MM" wall clock. */
export const clock = (min: number): string => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** ISO datetime at `min` minutes (mod 1440) on `date`. */
export const isoAt = (date: string, min: number): string =>
  `${date}T${clock(min)}:00Z`;

/** Minutes-of-day for an ISO datetime string (local components). */
export const minutesOfISO = (iso: string): number => {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

/**
 * Duration in minutes between two ISO datetimes read as wall-clock on the same
 * day, wrapping once past midnight (end-before-start ⇒ crosses into the next
 * day). The one place block length is computed — schedule/pursuits/projects all
 * share it instead of re-deriving `e >= s ? e - s : e + 1440 - s`.
 */
export const durationMin = (startIso: string, endIso: string): number => {
  const s = minutesOfISO(startIso);
  const e = minutesOfISO(endIso);
  return e >= s ? e - s : e + 1440 - s;
};

/**
 * Blocks → busy intervals in the waking frame, sorted by start (each ≥ 5 min so
 * a zero-length block still blocks its minute). `unfold` maps a raw
 * minute-of-day into the frame (see {@link awakeWindow}). The one place the
 * "busy map" is built — every placement function shares it.
 */
export const busyIntervalsOf = (
  blocks: PlanBlock[],
  unfold: (m: number) => number,
): Interval[] =>
  blocks
    .map((b) => {
      const s = unfold(minutesOfISO(b.start));
      const e = Math.max(s + 5, unfold(minutesOfISO(b.end)));
      return [s, e] as Interval;
    })
    .sort((a, b) => a[0] - b[0]);

/**
 * The first consolidated free gap of at least `minLen` minutes within
 * [from, until), scanning past the sorted `busy` intervals. Returns the slot
 * (clamped to `until`) or null when nothing that long is free. Shared by the
 * evening placement functions (release, practice-review, …).
 */
export function firstFreeSlot(
  busy: Interval[],
  from: number,
  until: number,
  minLen: number,
): Interval | null {
  let cursor = from;
  let slot: Interval | null = null;
  for (const [s, e] of busy) {
    if (e <= cursor) continue;
    if (s - cursor >= minLen) {
      slot = [cursor, Math.min(s, until)];
      break;
    }
    cursor = Math.max(cursor, e);
    if (cursor >= until) break;
  }
  if (!slot && until - cursor >= minLen) slot = [cursor, until];
  if (!slot || slot[1] - slot[0] < minLen) return null;
  return slot;
}

/** Continuous energy value → display band. */
export const bandFor = (v: number): EnergyLevel =>
  v >= 0.66 ? "high" : v >= 0.4 ? "medium" : "low";

/** "HH:MM" of a minutes value for copy ("lights out ≈ 23:45"). */
export const clockLabel = (min: number): string => clock(min);

/**
 * URL-safe slug used to build stable block uids (`commit-<slug>-<i>`,
 * `goal-<slug>`, `practice-<slug>`, …). The one definition — schedule.ts builds
 * uids with it and the API's plans path re-derives the same slug to MATCH those
 * uids, so they must never drift.
 */
export const blockSlug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
