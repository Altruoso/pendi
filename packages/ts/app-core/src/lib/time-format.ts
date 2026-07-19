// Wall-clock time formatting that honours the user's 12h/24h preference.
// The pure formatters now live in @pendi/types (so @pendi/ui can reuse them);
// this module only layers the reactive preference on top. (@pendi/ui components
// still take an `hour12` prop and call the pure `fmtClock`/`formatClock`.)
import { fmtClock, formatClock as formatClockPure } from '@pendi/types';
import { prefs } from './prefs.svelte.js';

export { fmtClock };
export { formatDuration, relativeDayLabel, formatCalendarDate } from '@pendi/types';
import { formatClockRange as formatClockRangePure } from '@pendi/types';

/** True when the user (reactively) prefers a 12-hour clock. */
export function isHour12(): boolean {
	return prefs.current.clock === '12h';
}

/**
 * Format a clock time from minutes-since-midnight, an "HH:MM[:ss]" string, or a
 * Date — respecting the user's preference unless `hour12` is given explicitly.
 */
export function formatClock(value: number | string | Date, hour12: boolean = isHour12()): string {
	return formatClockPure(value, hour12);
}

/** Clock range "9:00 → 10:30 AM" from minutes-since-midnight, honouring the preference. */
export function formatClockRange(
	startMin: number,
	endMin: number,
	hour12: boolean = isHour12()
): string {
	return formatClockRangePure(startMin, endMin, hour12);
}
