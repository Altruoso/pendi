/**
 * Shared, framework-agnostic formatting helpers for clocks, durations, and
 * user-facing dates. Lives in @pendi/types so every layer can reach it —
 * @pendi/ui (which can't depend on app-core), app-core, and the apps — instead
 * of each re-rolling its own clock/relative-day/duration formatter.
 *
 * Everything here is PURE: no reactive prefs, no ambient locale reads except an
 * explicit, SSR-guarded fallback. Callers that want the user's 12h/24h
 * preference pass `hour12` in (app-core's `time-format.ts` wraps these with the
 * reactive default). Dates go through @internationalized/date, never raw `Date`
 * math — see DESIGN.md.
 */
import {
  type CalendarDate,
  DateFormatter,
  getLocalTimeZone,
  parseAbsolute,
  parseDate,
  parseDateTime,
  today,
  toCalendarDate,
} from "@internationalized/date";

/** Format hours+minutes as "HH:MM" (24h) or "h:mm AM/PM" (12h). */
export function fmtClock(
  hours: number,
  minutes: number,
  hour12: boolean,
): string {
  const mm = String(((minutes % 60) + 60) % 60).padStart(2, "0");
  const h = ((hours % 24) + 24) % 24;
  if (!hour12) return `${String(h).padStart(2, "0")}:${mm}`;
  const period = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${period}`;
}

/**
 * Format a clock time from minutes-since-midnight, an "HH:MM[:ss]" string, or a
 * Date. `hour12` is explicit here (no ambient preference) — app-core's
 * `formatClock` wrapper supplies the reactive default.
 */
export function formatClock(
  value: number | string | Date,
  hour12: boolean,
): string {
  let h: number;
  let m: number;
  if (typeof value === "number") {
    h = Math.floor(value / 60);
    m = value % 60;
  } else if (value instanceof Date) {
    h = value.getHours();
    m = value.getMinutes();
  } else {
    const [hh, mm] = value.slice(0, 5).split(":");
    h = Number(hh);
    m = Number(mm);
  }
  if (!Number.isFinite(h) || !Number.isFinite(m))
    return typeof value === "string" ? value : "";
  return fmtClock(h, m, hour12);
}

/**
 * A clock range "9:00 → 10:30 AM" (12h, a period shared by both ends renders
 * once) / "09:00 → 10:30" (24h), from minutes-since-midnight. The arrow reads
 * as travel from start to end — detail heroes and booking readouts share it.
 */
export function formatClockRange(
  startMin: number,
  endMin: number,
  hour12: boolean,
): string {
  const start = formatClock(startMin, hour12);
  const end = formatClock(endMin, hour12);
  if (hour12) {
    const period = (s: string) => s.slice(-2);
    if (period(start) === period(end)) return `${start.slice(0, -3)} → ${end}`;
  }
  return `${start} → ${end}`;
}

export interface DurationOptions {
  /**
   * Round to the nearest half-hour and render spaced ("1.5 h" / "45 min").
   * Default false → exact, compact ("1h 30m" / "2h" / "45m").
   */
  roundHalfHour?: boolean;
}

/** Minutes → human duration. See {@link DurationOptions} for the two styles. */
export function formatDuration(
  minutes: number,
  opts: DurationOptions = {},
): string {
  if (opts.roundHalfHour) {
    const h = Math.round(minutes / 30) / 2;
    return h >= 1 ? `${h} h` : `${minutes} min`;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

const capitalize = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

const hasOffset = (iso: string): boolean =>
  /[zZ]/.test(iso) || /[+-]\d{2}:?\d{2}$/.test(iso);

/**
 * The calendar day an ISO string falls on, in `timeZone`. Accepts a date
 * ("yyyy-mm-dd" → that day, no shift), an absolute instant (with Z/offset →
 * resolved into the zone), or a zoneless datetime (wall-clock taken as local).
 */
function calendarDayOf(
  iso: string,
  timeZone: string,
): CalendarDate | undefined {
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return parseDate(iso);
    if (hasOffset(iso)) return toCalendarDate(parseAbsolute(iso, timeZone));
    return toCalendarDate(parseDateTime(iso));
  } catch {
    return undefined;
  }
}

export interface RelativeDayOptions {
  /** Lowercase the relative words ("today" vs "Today"). Default false. */
  lowercase?: boolean;
  /** Weekday style for the absolute fallback. Default "long". */
  weekday?: "long" | "short";
  /** Locale for the absolute fallback. Default "en". */
  locale?: string;
  /** IANA timezone; defaults to the runtime local zone. */
  timeZone?: string;
}

/**
 * "Today" / "Yesterday" / "Tomorrow" for a date within ±1 day of now (compared
 * as calendar days in `timeZone`), else the absolute date (e.g. "Monday, Jun 3").
 * Empty string for missing/unparseable input.
 */
export function relativeDayLabel(
  iso: string | undefined | null,
  opts: RelativeDayOptions = {},
): string {
  if (!iso) return "";
  const {
    lowercase = false,
    weekday = "long",
    locale = "en",
    timeZone = getLocalTimeZone(),
  } = opts;
  const day = calendarDayOf(iso, timeZone);
  if (!day) return "";
  const now = today(timeZone);
  const rel =
    day.compare(now) === 0
      ? "today"
      : day.compare(now.subtract({ days: 1 })) === 0
        ? "yesterday"
        : day.compare(now.add({ days: 1 })) === 0
          ? "tomorrow"
          : null;
  if (rel) return lowercase ? rel : capitalize(rel);
  return new DateFormatter(locale, {
    weekday,
    month: "short",
    day: "numeric",
    timeZone,
  }).format(day.toDate(timeZone));
}

/**
 * Absolute calendar date ("Jun 3" by default) from an ISO date or datetime.
 * The date portion is read as-is (no instant→zone conversion), matching the
 * chart/pace labels that render a stored `yyyy-mm-dd`.
 */
export function formatCalendarDate(
  iso: string,
  opts: {
    locale?: string;
    timeZone?: string;
  } & Intl.DateTimeFormatOptions = {},
): string {
  const nav = (globalThis as { navigator?: { language?: string } }).navigator;
  const {
    locale = nav?.language ?? "en-US",
    timeZone = "UTC",
    ...style
  } = opts;
  const fmtOpts: Intl.DateTimeFormatOptions =
    Object.keys(style).length > 0 ? style : { month: "short", day: "numeric" };
  return new DateFormatter(locale, { ...fmtOpts, timeZone }).format(
    parseDate(iso.slice(0, 10)).toDate(timeZone),
  );
}

/** Compact relative "time ago" for a past instant: "5m" / "3h" / "2d". */
export function timeAgo(iso: string | undefined | null, now: number): string {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
