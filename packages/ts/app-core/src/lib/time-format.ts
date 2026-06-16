// Wall-clock time formatting that honours the user's 12h/24h preference.
// One place so every time display stays consistent. (@pendi/ui components can't
// import prefs, so they take an `hour12` prop instead and reuse `fmtClock`.)
import { prefs } from './prefs.svelte.js';

/** Format hours+minutes as "HH:MM" (24h) or "h:mm AM/PM" (12h). */
export function fmtClock(hours: number, minutes: number, hour12: boolean): string {
	const mm = String(((minutes % 60) + 60) % 60).padStart(2, '0');
	const h = ((hours % 24) + 24) % 24;
	if (!hour12) return `${String(h).padStart(2, '0')}:${mm}`;
	const period = h < 12 ? 'AM' : 'PM';
	const h12 = h % 12 === 0 ? 12 : h % 12;
	return `${h12}:${mm} ${period}`;
}

/** True when the user (reactively) prefers a 12-hour clock. */
export function isHour12(): boolean {
	return prefs.current.clock === '12h';
}

/**
 * Format a clock time from minutes-since-midnight, an "HH:MM[:ss]" string, or a
 * Date — respecting the user's preference unless `hour12` is given explicitly.
 */
export function formatClock(value: number | string | Date, hour12: boolean = isHour12()): string {
	let h: number;
	let m: number;
	if (typeof value === 'number') {
		h = Math.floor(value / 60);
		m = value % 60;
	} else if (value instanceof Date) {
		h = value.getHours();
		m = value.getMinutes();
	} else {
		const [hh, mm] = value.slice(0, 5).split(':');
		h = Number(hh);
		m = Number(mm);
	}
	if (!Number.isFinite(h) || !Number.isFinite(m)) return typeof value === 'string' ? value : '';
	return fmtClock(h, m, hour12);
}
