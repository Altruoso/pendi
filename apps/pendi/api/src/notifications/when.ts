/**
 * Warm, unambiguous date/time wording for notification copy.
 *
 * DESIGN.md asks that the user's chosen clock format show in every time on
 * screen, but that preference lives client-side in `pendi_prefs` (localStorage)
 * and never reaches the server, so a push cannot honour it. Two consequences,
 * both deliberate:
 *
 * - The DATE is spelled, never numeric. "01/08" means two different days on
 *   either side of the Atlantic; "Sat 1 Aug" means one.
 * - The TIME is passed through as the local wall clock the user typed when they
 *   made the plan (`startLocal`, already "HH:MM"), which is the least
 *   surprising thing to echo back at them. Tapping through renders it in their
 *   chosen format, where the preference IS available.
 *
 * If the clock preference ever moves server-side (a profile field rather than
 * a browser pref), format the time here and the whole product follows.
 */
const DATE_FMT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "2026-08-01" → "Sat 1 Aug". Returns the input unchanged if it isn't a date. */
export function formatPlanDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return DATE_FMT.format(parsed);
}

/** "Sat 1 Aug at 16:00", dropping either half when it is missing. */
export function formatPlanWhen(date?: string, startLocal?: string): string {
  const day = date ? formatPlanDate(date) : '';
  if (day && startLocal) return `${day} at ${startLocal}`;
  return day || startLocal || '';
}
