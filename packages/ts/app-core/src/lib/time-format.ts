// The reactive 12h/24h preference, layered over the pure formatters in
// @pendi/types — @pendi/ui takes an `hour12` prop and calls those directly.
import { fmtClock, formatClock as formatClockPure } from '@pendi/types';
import { prefs } from './prefs.svelte.js';

export { fmtClock };
export { formatDuration, relativeDayLabel, formatCalendarDate } from '@pendi/types';
import { formatClockRange as formatClockRangePure } from '@pendi/types';

/** True when the user (reactively) prefers a 12-hour clock. */
export function isHour12(): boolean {
	return prefs.current.clock === '12h';
}

/** Minutes-since-midnight, an `"HH:MM[:ss]"` string, or a Date — the user's
 *  preference unless `hour12` is given explicitly. */
export function formatClock(value: number | string | Date, hour12: boolean = isHour12()): string {
	return formatClockPure(value, hour12);
}

/** A range ("9:00 → 10:30 AM") from minutes-since-midnight. */
export function formatClockRange(
	startMin: number,
	endMin: number,
	hour12: boolean = isHour12()
): string {
	return formatClockRangePure(startMin, endMin, hour12);
}
