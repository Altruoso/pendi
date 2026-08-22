/**
 * Date and time wording for notification copy.
 *
 * DESIGN.md asks that the reader's chosen clock format show in every time on
 * screen, but that preference lives in `pendi_prefs` (localStorage) and never
 * reaches the server, so a push cannot honour it. Hence: the DATE is spelled
 * rather than numeric, because "01/08" means two different days on either side
 * of the Atlantic; and the TIME is passed through as the wall clock they typed.
 * Tapping through renders it properly, where the preference IS available.
 */
const DATE_FMT = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "2026-08-01" → "Sat 1 Aug". Anything that is not a date passes through. */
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
