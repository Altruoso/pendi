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
	/** The person's explicit override. Wins over everything. */
	precision?: BlockPrecision;
	/** The declared register (`NatureTag`) carried from the seeding entity. */
	natures?: NatureTag[];
	/** The budget the minutes land in. Coarser than the register, used last. */
	kind?: TimeKind;
}

/**
 * Derive granularity from the register alone.
 *
 * `leisure` is the register the evidence is about: restorative play, whatever
 * budget it lives in. `break` and `rest` are named explicitly in §4.2 — the
 * study's own manipulation was a timed coffee break, so **a break gets a home,
 * not a timestamp**.
 *
 * Everything else stays a slot. "When in doubt prefer the unstructured
 * treatment" (§8.1) is about an ambiguous REGISTER, not about the whole day:
 * turning a person's 09:00 standup into "sometime in the morning" would lose
 * information they need, and precision costs a work-register task nothing.
 */
export function precisionForRegister(natures?: NatureTag[], kind?: TimeKind): BlockPrecision {
	if (natures?.includes('leisure')) return 'window';
	if (kind === 'break' || kind === 'rest') return 'window';
	return 'slot';
}

/** The explicit value if the person set one, otherwise the register's answer. */
export function resolvePrecision(block: PrecisionInput): BlockPrecision {
	return block.precision ?? precisionForRegister(block.natures, block.kind);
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
	/** Clamp inside this (its container's span, the visible day). */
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
	// The window must always contain the real minutes, whatever the bounds say.
	lo = Math.min(lo, start);
	hi = Math.max(hi, end);

	return { start: Math.max(0, lo), end: Math.min(1440, hi) };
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
