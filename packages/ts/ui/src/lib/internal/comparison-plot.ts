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
 * Fixed order, drawn from the theme's chart/kind tokens so every entry follows
 * `data-theme` and `data-accent` without the chart knowing which is active.
 * The hues are spread deliberately — 55°, 235°, 150°, 300°, 20°, 110° — so no
 * two adjacent slots collide for a red/green-blind reader. `--chart-4` is
 * skipped: it resolves to `--kind-break` at ~55°, the same hue as `--chart-1`'s
 * clementine, and two slots of one hue is a legend nobody can read.
 *
 * Identity is never colour ALONE here — the legend names every member and the
 * off-scale rail carries its own label — which is what keeps the wrap past six
 * honest rather than misleading.
 */
export const COMPARISON_PALETTE = [
	'var(--chart-1)',
	'var(--chart-3)',
	'var(--chart-2)',
	'var(--chart-5)',
	'var(--kind-connection)',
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
 */
export function describeChart(input: {
	members: readonly { label: string; typical: number; total: number; aboveAxis: boolean }[];
	band: { low: number; high: number };
	unit?: string;
	target?: number;
	dayCount: number;
}): string {
	const { members, band, unit, target, dayCount } = input;
	const u = unit ? ` ${unit}` : '';
	const days = `${dayCount} day${dayCount === 1 ? '' : 's'}`;
	if (!members.length) return `No one has logged anything yet over these ${days}.`;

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
