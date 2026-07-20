import { formatPlanDate, formatPlanWhen } from './when';

/**
 * Notification copy cannot reach the user's clock preference (it lives in
 * `pendi_prefs` in the browser), so the date has to read the same everywhere.
 */
describe('plan-together date wording', () => {
  it('spells the date instead of numbering it', () => {
    // "01/08" is 1 August or 8 January depending on the reader. "Sat 1 Aug"
    // is one day in every locale.
    expect(formatPlanDate('2026-08-01')).toBe('Sat 1 Aug');
  });

  it('reads a date near a month boundary without drifting a day', () => {
    // Parsed as UTC and formatted as UTC, so a server west of Greenwich cannot
    // render the previous day.
    expect(formatPlanDate('2026-01-01')).toBe('Thu 1 Jan');
    expect(formatPlanDate('2026-12-31')).toBe('Thu 31 Dec');
  });

  it('passes a non-date through untouched', () => {
    expect(formatPlanDate('someday')).toBe('someday');
  });

  it('joins a date and a wall clock', () => {
    expect(formatPlanWhen('2026-08-01', '16:00')).toBe('Sat 1 Aug at 16:00');
  });

  it('drops whichever half is missing', () => {
    // A recurring hangout has no single date; a date-only plan has no clock.
    expect(formatPlanWhen(undefined, '16:00')).toBe('16:00');
    expect(formatPlanWhen('2026-08-01', undefined)).toBe('Sat 1 Aug');
    expect(formatPlanWhen()).toBe('');
  });
});
