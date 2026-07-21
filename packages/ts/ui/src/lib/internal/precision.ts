/**
 * Register-aware time granularity: does this block claim a SLOT or a WINDOW?
 *
 * This is a product rule with an evidence base, not a styling preference.
 * Tonietto & Malkoc 2016 (13 studies): giving a leisure activity a specific
 * time makes it feel like work and measurably reduces enjoyment of the real
 * thing, and Study 4 shows **a start time alone is sufficient** to cause it.
 * "We only set the start, not the end" is not a mitigation. Rough scheduling
 * (a window, or just a day) eliminates the penalty entirely.
 * See docs/WELLBEING_EVIDENCE.md §4.2 and §8.1.
 *
 * So: a `window` block must never be shown as a clock time. It gets a span and
 * a rough phrase, and the surface holds the person to neither end of it.
 *
 * `PlanBlock.precision` absent means UNSTATED, not `slot` — nothing writes the
 * field yet, and `precision ?? "slot"` would resolve every break, meal, rest
 * and leisure block in existence to a precise time, which is the harm rather
 * than the fix. Absent falls back to the person's declared register.
 *
 * Pure and framework-free so it can be unit-tested without a DOM.
 */
import type { NatureTag, TimeKind } from '@pendi/types';

export type BlockPrecision = 'slot' | 'window';

export interface PrecisionInput {
	/** The person's explicit override, or the engine's stamp. Wins over all. */
	precision?: BlockPrecision;
	/** The declared register (`NatureTag`) carried from the seeding entity. */
	natures?: NatureTag[];
	/** The budget the minutes land in. Only the `break` value is consulted. */
	kind?: TimeKind;
	/** How the block behaves. Only the `break` value is consulted. */
	activityType?: string;
}

/**
 * Derive granularity from the DECLARED register, and nothing else.
 *
 * This deliberately mirrors `precisionFor` in `@pendi/engine` (plus the break
 * clause `generateDayPlan` applies around it) so a surface rendering an
 * engine-produced block and a surface rendering a hand-built one can never
 * disagree. The canonical rule is moving into `@pendi/types`; when it lands,
 * this should delegate rather than keep a second copy.
 *
 *  - `obligation` wins over `leisure` the way it wins the budget: the standing
 *    volunteer shift is restorative AND something you are expected at.
 *  - `leisure` alone is the register §4.2 is about.
 *  - a **break** is the one place the evidence names an ACTIVITY rather than a
 *    register, because Study 6b's manipulation literally was a timed coffee
 *    break. Breaks carry no natures of their own, so without this they fall
 *    through as unstated.
 *  - anything else returns `undefined`: tags carrying no register (`personal`,
 *    `social` alone) say nothing about whether this is work, and **unstated is
 *    a real answer**, not a synonym for `slot`. Notably `rest` is NOT a window
 *    clause here — it is an activity inference, and `PlanBlock.precision` is
 *    explicitly "chosen from the register, NEVER from the activity".
 */
export function precisionForRegister(
	natures?: NatureTag[],
	kind?: TimeKind,
	activityType?: string
): BlockPrecision | undefined {
	if (kind === 'break' || activityType === 'break') return 'window';
	if (!natures?.length) return undefined;
	if (natures.includes('obligation')) return 'slot';
	if (natures.includes('leisure')) return 'window';
	return undefined;
}

/**
 * What a SURFACE should draw. The explicit value if there is one, otherwise the
 * register's answer, otherwise a slot.
 *
 * That final fallback is a rendering last resort, not a claim: a timeline has
 * to put something on the screen, and inventing a rough band for a block nobody
 * called leisure would be as much of a fabrication as inventing a clock time
 * for one they did. It is deliberately NOT the same thing as `precision ?? 'slot'`
 * on the data — nothing here writes back, and `precisionForRegister` still
 * returns `undefined` so a caller that needs the honest three-way answer gets
 * it.
 */
export function resolvePrecision(block: PrecisionInput): BlockPrecision {
	return (
		block.precision ?? precisionForRegister(block.natures, block.kind, block.activityType) ?? 'slot'
	);
}

export interface Span {
	start: number;
	end: number;
}

export interface WindowOptions {
	/** Round the window's edges to this many minutes. Default 30. */
	grainMin?: number;
	/** Never narrower than this. Default 120. */
	minSpanMin?: number;
	/** Always at least this much roomier than the block itself. Default 60. */
	padMin?: number;
	/**
	 * Clamp inside this: the container's span, or the visible day. The window
	 * asserts NO day boundary of its own — minutes here may be unfolded past
	 * midnight (the engine's own currency for a late night), so a hardcoded
	 * 0..1440 ceiling would silently cut a 23:20 → 01:00 block's window down to
	 * something that does not even cover it. If you have a day, pass it.
	 */
	bounds?: Span;
}

const DEFAULT_GRAIN_MIN = 30;
const DEFAULT_MIN_SPAN_MIN = 120;
const DEFAULT_PAD_MIN = 60;

/**
 * The span a `window` block is DRAWN across: the block's own minutes, widened
 * and rounded outwards so no edge of it reads as an appointment.
 *
 * Clamped to `bounds` (a leisure block inside a workday stays inside that
 * workday, so widening can never push a child out of the container it was
 * resolved into), but never narrower than the block itself — an honest window
 * always covers the real minutes.
 */
export function windowFor(span: Span, opts: WindowOptions = {}): Span {
	const grain = Math.max(1, opts.grainMin ?? DEFAULT_GRAIN_MIN);
	const minSpan = Math.max(0, opts.minSpanMin ?? DEFAULT_MIN_SPAN_MIN);
	const pad = Math.max(0, opts.padMin ?? DEFAULT_PAD_MIN);

	const start = span.start;
	const end = Math.max(span.end, span.start);
	const want = Math.max(minSpan, end - start + pad);
	const mid = (start + end) / 2;

	let lo = Math.floor((mid - want / 2) / grain) * grain;
	let hi = Math.ceil((mid + want / 2) / grain) * grain;

	if (opts.bounds) {
		lo = Math.max(lo, opts.bounds.start);
		hi = Math.min(hi, opts.bounds.end);
	}
	// Reconcile LAST, so nothing above can leave a window that fails to cover
	// the minutes it is a window for. Any ceiling belongs in `bounds`.
	return { start: Math.min(lo, start), end: Math.max(hi, end) };
}

/**
 * A rough part of the day. This is the phrase a window block wears INSTEAD of
 * a clock range, so the person has somewhere to put the thing without being
 * held to a minute.
 */
export function partOfDay(min: number): string {
	const m = ((Math.round(min) % 1440) + 1440) % 1440;
	if (m < 5 * 60) return 'overnight';
	if (m < 8 * 60) return 'early morning';
	if (m < 12 * 60) return 'morning';
	if (m < 14 * 60) return 'midday';
	if (m < 17 * 60) return 'afternoon';
	if (m < 21 * 60) return 'evening';
	return 'night';
}

/**
 * A duration said roughly: "40m", "1h", "1h 30m". Deliberately not a range and
 * not a countdown — how long the thing takes is useful; when it starts is what
 * costs enjoyment.
 */
export function roughDuration(min: number): string {
	const total = Math.max(0, Math.round(min));
	if (total < 60) return `${Math.max(5, Math.round(total / 5) * 5)}m`;
	const rounded = Math.round(total / 15) * 15;
	const h = Math.floor(rounded / 60);
	const m = rounded % 60;
	return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * The whole label for a window block, e.g. "morning · about 45m". The window's
 * midpoint names the part of day; the BLOCK's own length is the duration, since
 * the widened span is a place to put it, not a claim about how long it takes.
 */
export function windowLabel(nominal: Span, drawn: Span): string {
	const mid = (drawn.start + drawn.end) / 2;
	return `${partOfDay(mid)} · about ${roughDuration(nominal.end - nominal.start)}`;
}
