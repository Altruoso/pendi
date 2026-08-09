/**
 * The geometry behind `comparison-chart.svelte` — day bucketing, path
 * segmentation, off-scale routing, label placement and palette assignment.
 *
 * Pure and dependency-light on purpose: the component owns pixels and the
 * design tokens, this module owns every decision that has a right answer. It
 * computes NO statistics. The band, each member's `typical`/`total` and the
 * `aboveAxis` flag all arrive already decided by `robustBand`/`median` in
 * `@pendi/types`, and re-deriving any of them here would let the chart and the
 * API disagree about the same person.
 *
 * **The rule this file exists to enforce** (stated on `ComparisonOutlierPoint`
 * and `ComparisonSeriesResponse` in `@pendi/types`, and binding): a member
 * whose `aboveAxis` is true is ONE off-scale series carrying one real number,
 * not a scatter of per-day exceptions. Somebody logging twenty glasses among
 * people logging twelve is having their ordinary days, higher up — drawing
 * that flat produces about thirty "beyond the chart" badges a month aimed at
 * one person, which is scorekeeping dressed as chart furniture.
 * {@link routeOutliers} is the single place that split is made, so no renderer
 * can make it a second, different way.
 */

import { parseDate } from '@internationalized/date';
import type { ComparisonOutlierPoint } from '@pendi/types';

/**
 * Member colours, assigned by position and never by value.
 *
 * **Every entry is accent-INDEPENDENT, and that is the constraint that picked
 * them.** `--chart-1` resolves to `var(--primary)`, which follows `data-accent`
 * — a free user choice — so a palette containing it has no fixed hue at all.
 * The collisions are exact, not theoretical: four of the seven accents share a
 * hue angle with a `--kind-*` token, Sky with `--kind-work` at 235°, Sage with
 * `--kind-movement` at 150°, Lavender with `--kind-rest` at 300° and Clementine
 * — the DEFAULT accent — with `--kind-break` at 55°. On **Dawn and Light** (the
 * bare `:root` block, which `light` does not override) Sky is
 * `oklch(0.62 0.11 235)` and so is `--kind-work`: the same three numbers, so
 * the two lines are one colour. Elsewhere they stay close rather than equal —
 * `contrast` and `sand` restate `--kind-work` at their own lightness and
 * chroma, and on the dark families Sky keeps 0.62 (it has no dark override)
 * against `--kind-work`'s 0.7 at the same hue. A Sky user comparing with a
 * single friend is the most ordinary configuration this feature has, and it is
 * the one that breaks. So the accent tokens stay out, and the `--kind-*` family
 * plus `--leisure` and `--mind` supply eight fixed hues instead — all defined
 * in every theme block, so the palette still follows `data-theme` while owing
 * nothing to `data-accent`.
 *
 * Hues in slot order, on the base block: 235°, 55°, 150°, 330°, 195°, 20°,
 * 300°, 110°. **`sand` shifts several of these by a few degrees** (work 240°,
 * movement 160°, connection 15°), so the guarantees below are the worst case
 * across all six theme blocks, not the base block's own figures:
 *
 *  - **Consecutive slots are at least 75° apart** — the tightest is `sand`'s
 *    connection 15° → rest 300°. So each member added is far from the one
 *    before them.
 *  - **The first four are at least 80° apart pairwise** — the tightest is
 *    `sand`'s work 240° ↔ movement 160° — which covers the common comparison.
 *    Past that the spread necessarily tightens: eight hues over a 360° wheel
 *    average 45°, and by the eighth slot the closest pair (`--leisure` 330° and
 *    `--kind-rest` 300°) is about 30° apart.
 *
 * Hue angle is the pessimistic reading, because lightness and chroma separate
 * these too. Minimum pairwise OKLab ΔE over all eight slots runs 0.069 (dusk,
 * leisure/rest) to 0.082 — and the theme with the tightest ANGLES, `sand`, is
 * the best-separated of the six perceptually, which is exactly why the angle
 * figures above must not be read as the whole story in either direction.
 *
 * **Past the eighth member the colours repeat.** That is survivable only
 * because colour is never the sole carrier of identity here: the legend names
 * every member beside their swatch, and an off-scale rail carries its own
 * label. A reader who cannot tell two lines apart can always still read who is
 * who.
 */
export const COMPARISON_PALETTE = [
	'var(--kind-work)',
	'var(--kind-break)',
	'var(--kind-movement)',
	'var(--leisure)',
	'var(--mind)',
	'var(--kind-connection)',
	'var(--kind-rest)',
	'var(--kind-personal)'
] as const;

/** The palette entry for a member at `index`, wrapping past the end. */
export function paletteColor(index: number): string {
	const n = COMPARISON_PALETTE.length;
	// A negative index is a caller bug, not a reason to hand back `undefined`.
	return COMPARISON_PALETTE[((index % n) + n) % n];
}

/**
 * Every ISO day in `[from, to]` inclusive, ascending.
 *
 * `@internationalized/date` rather than `Date` arithmetic: a plain
 * `+86400000` walk crosses a DST boundary and starts emitting the same
 * calendar day twice (or skipping one), which silently shifts every point
 * after it. Returns `[]` when the window is inverted or either end is
 * unparseable, so a bad window renders an empty chart instead of throwing
 * inside a template.
 */
export function enumerateDays(from: string, to: string): string[] {
	let cursor;
	let end;
	try {
		cursor = parseDate(from);
		end = parseDate(to);
	} catch {
		return [];
	}
	if (cursor.compare(end) > 0) return [];
	const days: string[] = [];
	// A comparison window is a month or so; the cap is a guard against a
	// pathological `to`, not an expected limit.
	for (let i = 0; i < 4000 && cursor.compare(end) <= 0; i++) {
		days.push(cursor.toString());
		cursor = cursor.add({ days: 1 });
	}
	return days;
}

/** One plotted day: `x` is the day's index in the window, `y` the value the */
/*  path uses (clamped to the axis), `value` the real one. */
export interface PlotPoint {
	x: number;
	/** Clamped to `axisMax` — what the line is drawn at. */
	y: number;
	/** What the member actually logged. Equals `y` unless `clamped`. */
	value: number;
	/** True when `value` exceeded the axis and `y` was pulled down to it. */
	clamped: boolean;
	day: string;
}

/**
 * Contiguous runs of LOGGED days, values clamped to `axisMax`.
 *
 * The gaps are the point. An absent day is un-logged, never a measured zero
 * (`ComparisonMemberSeries.counts`), so the line BREAKS there instead of
 * diving to the floor and back: back-filling zeros turns "I did not record
 * this" into "I did none of this", which is false, unkind, and drags the
 * picture down for everybody. A stored `0` is treated the same way as an
 * absent key, because that is what it means upstream — `robust-stats.ts`
 * cannot tell absence from zero either, which is why the API filters to
 * positive values before banding.
 *
 * Each run is returned separately so the caller draws one `<path>` per run and
 * a lone day still gets a dot rather than vanishing for want of a second point.
 */
export function toSegments(
	counts: Record<string, number>,
	days: string[],
	axisMax: number
): PlotPoint[][] {
	const segments: PlotPoint[][] = [];
	let run: PlotPoint[] = [];
	for (let x = 0; x < days.length; x++) {
		const day = days[x];
		const value = counts[day];
		if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
			if (run.length) segments.push(run);
			run = [];
			continue;
		}
		run.push({
			x,
			y: Math.min(value, axisMax),
			value,
			clamped: value > axisMax,
			day
		});
	}
	if (run.length) segments.push(run);
	return segments;
}

/** A member reduced to the one fact the off-scale rail draws. */
export interface OffScaleMember {
	userId: string;
	/** Their real ordinary day — the number the rail is labelled with. */
	typical: number;
}

/** The two populations `outlierPoints` actually contains, told apart. */
export interface RoutedOutliers {
	/**
	 * Days that stand out for someone whose ordinary day fits on the axis.
	 * These DO become individual markers: a genuinely unusual day, clamped at
	 * the top edge with its real number legible.
	 */
	dayMarkers: ComparisonOutlierPoint[];
	/**
	 * Members drawn once, off-scale, in the order they appear in `series`.
	 * Their points are deliberately DISCARDED rather than returned — there is
	 * no caller for them, and a caller who had them would draw the thirty
	 * badges this split exists to prevent.
	 */
	offScale: OffScaleMember[];
}

/**
 * Split `outlierPoints` into the two things it is really carrying.
 *
 * `aboveAxis` decides it, per member, exactly once. Everything belonging to an
 * off-scale member collapses into a single entry labelled with their real
 * `typical`; everything else stays a per-day marker. A point whose `userId` is
 * not in `series` (a member who left mid-window, a stale payload) is dropped
 * rather than drawn anonymously — an unattributable marker is a number
 * hovering over the chart accusing nobody in particular.
 *
 * Hidden members are filtered by the caller through `series`, so toggling
 * somebody off in the legend removes their rail and their markers together.
 */
export function routeOutliers(
	series: readonly { userId: string; typical: number; aboveAxis: boolean }[],
	outlierPoints: readonly ComparisonOutlierPoint[] = []
): RoutedOutliers {
	const known = new Map(series.map((s) => [s.userId, s]));
	const dayMarkers: ComparisonOutlierPoint[] = [];
	for (const p of outlierPoints) {
		const member = known.get(p.userId);
		if (!member || member.aboveAxis) continue;
		dayMarkers.push(p);
	}
	const offScale = series
		.filter((s) => s.aboveAxis)
		.map((s) => ({ userId: s.userId, typical: s.typical }));
	return { dayMarkers, offScale };
}

/** A marker's label, and which stacked row keeps it off its neighbours. */
export interface PlacedLabel<T> {
	item: T;
	/** 0 is the row nearest the axis; each step is one label-height further up. */
	row: number;
}

/**
 * Stack labels into rows so two markers close together never overprint.
 *
 * Greedy and left-to-right: each label takes the lowest row whose last
 * occupant ended at least `minGap` away in x. Deterministic — equal x values
 * keep their input order — so a re-render never reshuffles the rows under the
 * reader.
 */
export function stackLabels<T>(
	items: readonly T[],
	xOf: (item: T) => number,
	minGap: number
): PlacedLabel<T>[] {
	const ordered = items.map((item, i) => ({ item, i, x: xOf(item) }));
	ordered.sort((a, b) => a.x - b.x || a.i - b.i);
	const rowEnds: number[] = [];
	const placed: PlacedLabel<T>[] = [];
	for (const entry of ordered) {
		let row = rowEnds.findIndex((end) => entry.x - end >= minGap);
		if (row === -1) row = rowEnds.length;
		rowEnds[row] = entry.x;
		placed.push({ item: entry.item, row });
	}
	return placed;
}

/**
 * Ticks for the x rail: the first and last day, plus evenly spaced days
 * between, never more than `maxTicks` and never repeating an index.
 */
export function dayTicks(dayCount: number, maxTicks = 4): number[] {
	if (dayCount <= 0) return [];
	if (dayCount === 1) return [0];
	const n = Math.max(2, Math.min(maxTicks, dayCount));
	const ticks = new Set<number>();
	for (let i = 0; i < n; i++) ticks.add(Math.round((i * (dayCount - 1)) / (n - 1)));
	return [...ticks].sort((a, b) => a - b);
}

/**
 * The chart's text alternative — who is in it and roughly what it says.
 *
 * Deliberately flat prose with no ordering claim: members are described in the
 * order given, never sorted by value, and nobody is called ahead or behind.
 * An off-scale member is described as logging more, with their real number,
 * which is the whole of what the data says about them.
 *
 * **`members` is who is VISIBLE; `memberCount` is how many are in the
 * comparison at all.** The two differ exactly when the reader has toggled
 * somebody off, and the empty case has to tell those apart: a chart whose
 * members are all hidden must not tell a screen-reader user that nobody has
 * logged anything, while the visible overlay says they are merely tucked away.
 * Two modalities disagreeing about what is true is worse than either message
 * alone.
 */
export function describeChart(input: {
	/** The members actually drawn right now. */
	members: readonly { label: string; typical: number; total: number; aboveAxis: boolean }[];
	/** Everyone in the comparison, hidden included. Omitted means nobody is
	 *  hidden, so it defaults to the visible count. */
	memberCount?: number;
	band: { low: number; high: number };
	unit?: string;
	target?: number;
	dayCount: number;
}): string {
	const { members, memberCount, band, unit, target, dayCount } = input;
	const u = unit ? ` ${unit}` : '';
	const days = `${dayCount} day${dayCount === 1 ? '' : 's'}`;
	if (!members.length) {
		return (memberCount ?? members.length) > 0
			? 'Everyone in this comparison is hidden right now — pick a name to show them again.'
			: 'Nobody has joined this comparison yet.';
	}

	const parts = members.map((m) => {
		const typical = m.typical > 0 ? `typically ${m.typical}${u} a day` : 'nothing logged yet';
		const above = m.aboveAxis ? ', above the range this chart draws' : '';
		return `${m.label}: ${typical}, ${m.total}${u} in total${above}`;
	});
	const bandText =
		band.high > 0
			? ` Most days across the group land between ${band.low} and ${band.high}${u}.`
			: '';
	const targetText = target != null ? ` The shared goal is ${target}${u} a day.` : '';
	return `Over ${days} — ${parts.join('; ')}.${bandText}${targetText}`;
}
