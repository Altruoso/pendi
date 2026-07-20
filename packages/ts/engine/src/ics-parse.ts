import type { ExternalEvent } from "@pendi/types";

/**
 * iCalendar (RFC 5545) → normalized `ExternalEvent[]`.
 *
 * Lives in `@pendi/engine`, not the API, because local/on-device file import
 * must work with NO SERVER: the same parser runs in the API for a polled
 * subscription URL and in the native app for a user-picked `.ics` file. Pure —
 * no I/O, no fetching; the caller supplies the document text.
 *
 * RECURRENCE MUST BE FULLY EXPANDED HERE. `ExternalEvent` has no `rrule` field
 * on purpose: the engine's own `occursOn` (time.ts) understands only
 * `FREQ=DAILY` and `FREQ=WEEKLY;BYDAY=…` and SILENTLY RETURNS TRUE for anything
 * else, so passing a real-world rule (MONTHLY, INTERVAL, COUNT, UNTIL,
 * BYMONTHDAY) downstream would explode it into a daily event. This function is
 * the ONLY place RRULE is interpreted; every consumer sees concrete
 * occurrences. Use ical.js's `RecurExpansion` rather than hand-rolling it, and
 * honour EXDATE plus `RECURRENCE-ID` overrides.
 *
 * Each expanded occurrence needs a per-occurrence-distinct `uid` (the storage
 * upsert key is `(sourceId, uid)`) — e.g. `⟨VEVENT UID⟩#⟨occurrence start⟩`.
 */
export interface ParseIcsOptions {
  /** The `CalendarSource` these events belong to; stamped on every result. */
  sourceId: string;
  /**
   * Expansion window (YYYY-MM-DD, inclusive). An unbounded rule is infinite, so
   * expansion MUST be bounded — never expand without a horizon.
   */
  from: string;
  to: string;
  /**
   * IANA zone to resolve floating/zoned times into the local ISO strings
   * `ExternalEvent.start`/`end` carry. Defaults to the host zone when omitted.
   */
  timeZone?: string;
  /** Safety cap on emitted occurrences (a pathological rule can be enormous). */
  maxEvents?: number;
}

export function parseIcs(
  _text: string,
  _opts: ParseIcsOptions,
): Omit<ExternalEvent, "id">[] {
  throw new Error("parseIcs: not implemented");
}
