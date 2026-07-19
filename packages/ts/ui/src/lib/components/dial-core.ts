// Shared 24h clock-dial math: the canonical "HH:mm" time helpers plus the
// polar geometry and pointer/keyboard slider mechanics every dial-shaped
// control composes (clock-range-dial, sleep-schedule-ring). Hoisted here so
// the dials can never drift apart in feel — a fix to the pointer rounding or
// the arc geometry lands in all of them at once. Both dials are drawn in a
// square `size` viewBox with the clock centred at size/2, minute 0 at 12
// o'clock, minutes increasing clockwise.

export const DAY = 1440;

/** Wrap any minute value onto the 24h clock (handles negatives). */
export function wrapDay(min: number): number {
	return ((min % DAY) + DAY) % DAY;
}

/** "HH:mm" (24h) -> minutes since midnight; tolerant of bad input. */
export function timeToMinutes(hhmm: string): number {
	const [h, m] = (hhmm ?? '').split(':').map((n) => Number.parseInt(n, 10));
	if (Number.isNaN(h)) return 0;
	return wrapDay(h * 60 + (m || 0));
}

/** Minutes since midnight -> "HH:mm" (24h, canonical). */
export function minutesToTime(min: number): string {
	const t = wrapDay(Math.round(min));
	const h = Math.floor(t / 60);
	const m = t % 60;
	return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Forward span start -> end, wrapping across midnight, as "16h" / "7h 30m". */
export function formatSpan(min: number): string {
	const t = wrapDay(min);
	const h = Math.floor(t / 60);
	const m = t % 60;
	return m ? `${h}h ${m}m` : `${h}h`;
}

/** "23:30" -> "11:30 PM" when hour12 display is on; canonical otherwise. */
export function formatClock(t: string, hour12: boolean): string {
	if (!hour12) return t;
	const min = timeToMinutes(t);
	const h = Math.floor(min / 60);
	const m = min % 60;
	const meridiem = h < 12 ? 'AM' : 'PM';
	const h12 = h % 12 === 0 ? 12 : h % 12;
	return `${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
}

/** The (x, y) at radius `r` for a minute-of-day, on a dial centred in `size`. */
export function dialPolar(size: number, r: number, min: number): [number, number] {
	const a = (min / DAY) * Math.PI * 2 - Math.PI / 2;
	const c = size / 2;
	return [c + r * Math.cos(a), c + r * Math.sin(a)];
}

/** SVG path for the arc from minute `a` forward (clockwise) to minute `b`. */
export function dialArc(size: number, r: number, a: number, b: number): string {
	const [x1, y1] = dialPolar(size, r, a);
	const [x2, y2] = dialPolar(size, r, b);
	const sweep = wrapDay(b - a);
	const large = sweep > DAY / 2 ? 1 : 0;
	return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

/** The minute-of-day under a pointer event, snapped to `minuteStep`. */
export function dialPointerToMinutes(
	svg: SVGSVGElement | null,
	size: number,
	minuteStep: number,
	e: PointerEvent
): number {
	if (!svg) return 0;
	const rect = svg.getBoundingClientRect();
	const c = size / 2;
	const x = ((e.clientX - rect.left) / rect.width) * size;
	const y = ((e.clientY - rect.top) / rect.height) * size;
	let a = Math.atan2(y - c, x - c) + Math.PI / 2;
	if (a < 0) a += Math.PI * 2;
	const m = Math.round(((a / (Math.PI * 2)) * DAY) / minuteStep) * minuteStep;
	return wrapDay(m);
}

/** Arrow-key nudge for a dial handle: +/- `minuteStep`, or 0 for other keys. */
export function dialKeyDelta(e: KeyboardEvent, minuteStep: number): number {
	if (e.key === 'ArrowUp' || e.key === 'ArrowRight') return minuteStep;
	if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') return -minuteStep;
	return 0;
}

/**
 * Focus treatment for SVG dial handles. Tailwind's `ring-*` utilities are
 * box-shadows, which browsers do not paint on SVG shapes (they have no CSS
 * box) — an outline IS drawn around focused SVG elements, so keyboard focus
 * stays visible. `outline-solid` restores the style that `outline-none`
 * zeroes out.
 */
export const DIAL_HANDLE_FOCUS =
	'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
