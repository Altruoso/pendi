/**
 * The geometry behind `comparison-chart.svelte` — day bucketing, path
 * segmentation and bridging, off-scale routing, label and face placement, and
 * palette assignment.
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
import { COMPARISON_PALETTE } from './comparison-palette.js';

/**
 * The member colours — re-exported, never redeclared.
 *
 * The list itself lives in `comparison-palette.ts` because `@pendi/app-core`
 * needs the identical eight tokens in the identical order to build the explicit
 * per-member colours its surfaces pass in, and a second copy here would be a
 * copy neither package's tests could see drift in. See that module for why
 * every entry has to be accent-independent.
 */
export { COMPARISON_PALETTE };

/**
 * The palette entry for a member at `index`, wrapping past the end.
 *
 * **Positional, and deliberately blind to who is looking.** This is the chart's
 * fallback for a series that arrived with no `color`; the viewer-aware
 * assignment (slot 0 reserved for whoever is reading, wherever they sit in the
 * member list) is `seriesColors` in `@pendi/app-core`, and the two disagree
 * whenever the viewer is not first. A presentational component has no notion of
 * a viewer, so it cannot reproduce that — which is why every surface passes
 * explicit colours and this stays a floor rather than a second opinion.
 */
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
 * This is the SOLID half of a member's line, and on its own it is not enough to
 * draw one — see {@link toTrack}, the only caller a renderer should have. A run
 * needs two consecutive logged days to be a line at all, so somebody who logs
 * Mon/Wed/Fri produces three one-point runs and nothing joins them. Runs say
 * where the line is CONTINUOUS; `toTrack` adds the bridges over everything
 * else.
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

/** A hop from one logged day to the next over at least one un-logged day. */
export interface PlotBridge {
	from: PlotPoint;
	to: PlotPoint;
	/** Un-logged days in between — 1 for a single skipped day. Never 0. */
	gapDays: number;
}

/** One member's whole line, in the pieces a renderer draws separately. */
export interface PlotTrack {
	/** Every logged day, ascending. Each one gets its own dot. */
	points: PlotPoint[];
	/** Stretches of CONSECUTIVE logged days — drawn solid. */
	runs: PlotPoint[][];
	/** The joins over the un-logged days — drawn faint and dashed. */
	bridges: PlotBridge[];
	/** Their most recent logged day, or null when they logged nothing. Where
	 *  their face goes. */
	last: PlotPoint | null;
}

/**
 * A member's logged days as ONE followable line, with absence still visible.
 *
 * The bug this exists to end: {@link toSegments} alone renders a person who
 * logs Mon/Wed/Fri as three separate one-point runs, and a one-point run is a
 * bare dot with no path. Sparse logging is most real logging, so the chart was
 * a scatter of disconnected dots for almost everybody — you could not follow a
 * person through it at all.
 *
 * Connecting the dots and drawing the line down to zero across the gap are NOT
 * the same fix, and only the first one is honest. An absent day is un-logged,
 * never a measured zero (`ComparisonMemberSeries.counts`), so nothing here ever
 * invents a value for it. What it adds is a **bridge**: a join between the two
 * days that were logged, carrying how many days it skipped so the renderer can
 * draw it as visibly less than a measurement — fainter and dashed — while still
 * letting the eye walk from one end of a person's month to the other. The dots
 * in `points` are the measurements; the solid `runs` are days that really did
 * follow one another; the `bridges` are the reader's own inference, drawn as
 * such.
 *
 * Degenerate by design at both extremes: log every day and there are no
 * bridges, just one solid run; log twice in a month and there are no runs at
 * all, just two dots and the long faint bridge between them.
 */
export function toTrack(
	counts: Record<string, number>,
	days: string[],
	axisMax: number
): PlotTrack {
	const runs = toSegments(counts, days, axisMax);
	const bridges: PlotBridge[] = [];
	for (let i = 1; i < runs.length; i++) {
		const from = runs[i - 1][runs[i - 1].length - 1];
		const to = runs[i][0];
		// Consecutive runs are separated by at least one un-logged day, by
		// construction — `toSegments` only breaks a run where a day was absent.
		bridges.push({ from, to, gapDays: to.x - from.x - 1 });
	}
	const points = runs.flat();
	return { points, runs, bridges, last: points.length ? points[points.length - 1] : null };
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
 * How far row `row` moves a label off its own anchor, in pixels.
 *
 * Rows ALTERNATE — 0 stays put, 1 goes up, 2 goes down, 3 goes twice up, and so
 * on. A one-directional ladder is fine for the day markers, which hang off the
 * ceiling and have the whole chart below them, but a face pinned to a line
 * running along the top of the plot has no room above it and plenty below.
 * Alternating uses both, so a crowded cluster spreads around its anchors
 * instead of marching off one edge.
 *
 * Only meaningful for the {@link StackRise} form of {@link stackLabels}; the
 * plain form's `row` is a row index the caller multiplies out itself.
 */
export function rowOffset(row: number, step: number): number {
	if (row <= 0) return 0;
	return (row % 2 === 1 ? -1 : 1) * Math.ceil(row / 2) * step;
}

/**
 * The second axis, when one label-height of clearance in x is not the whole
 * question. See {@link stackLabels}.
 */
export interface StackRise<T> {
	/** The label's natural y, in the same pixels as `step`. */
	yOf: (item: T) => number;
	/** What one row is worth vertically. */
	step: number;
	/** How close two PLACED labels may sit vertically before they overprint. */
	minRise: number;
}

/**
 * Stack labels into rows so two of them close together never overprint.
 *
 * Greedy and left-to-right, deterministic: equal x values keep their input
 * order, so a re-render never reshuffles the rows under the reader.
 *
 * **Two shapes, one algorithm.** Without `rise` this is the flat case — labels
 * that all sit at the same height (the day markers along the ceiling), where
 * "too close" is only ever a question about x, and each label takes the lowest
 * row whose last occupant ended at least `minGap` away. With `rise` it is the
 * two-dimensional case — faces pinned to their own line's last point, which
 * carry a y of their own — and two labels contend only when they are close in
 * BOTH axes. Members drawn far apart vertically therefore stay on row 0 and on
 * their own point, which is the whole reason the second axis is worth having.
 *
 * The 2-D form checks PLACED positions, not anchors, and that distinction is
 * load-bearing: three faces at the same x and 14px apart would each clear their
 * neighbour by anchor, and the third would land straight on top of the second
 * once the second had been lifted. So every candidate row is tested against
 * where the already-placed labels actually ended up.
 */
export function stackLabels<T>(
	items: readonly T[],
	xOf: (item: T) => number,
	minGap: number,
	rise?: StackRise<T>
): PlacedLabel<T>[] {
	const ordered = items.map((item, i) => ({ item, i, x: xOf(item) }));
	ordered.sort((a, b) => a.x - b.x || a.i - b.i);
	const placed: PlacedLabel<T>[] = [];

	if (!rise) {
		const rowEnds: number[] = [];
		for (const entry of ordered) {
			let row = rowEnds.findIndex((end) => entry.x - end >= minGap);
			if (row === -1) row = rowEnds.length;
			rowEnds[row] = entry.x;
			placed.push({ item: entry.item, row });
		}
		return placed;
	}

	const taken: { x: number; y: number }[] = [];
	for (const entry of ordered) {
		const anchorY = rise.yOf(entry.item);
		// Bounded: with n labels there are at most n occupied positions, so a
		// ladder of 2n+1 rungs always has a free one. The cap is a guard against
		// a non-finite y, not an expected limit.
		const cap = 2 * ordered.length + 1;
		let row = 0;
		let y = anchorY;
		for (; row < cap; row++) {
			y = anchorY + rowOffset(row, rise.step);
			const clash = taken.some(
				(t) => Math.abs(t.x - entry.x) < minGap && Math.abs(t.y - y) < rise.minRise
			);
			if (!clash) break;
		}
		taken.push({ x: entry.x, y });
		placed.push({ item: entry.item, row: Math.min(row, cap - 1) });
	}
	return placed;
}

/** How big a face may be, and how little room is worth drawing one in. */
export const AVATAR_MIN_SIZE = 16;
export const AVATAR_MAX_SIZE = 26;
/** Below this plot height the faces move to the strip under the chart. */
export const AVATAR_MIN_PLOT_HEIGHT = 72;
/** Breathing room between two faces, and between a face and the axis numbers. */
export const AVATAR_GAP = 2;

/**
 * The face diameter this plot can host, or 0 when it should host none.
 *
 * Sized from the room available rather than fixed, because the same component
 * draws a 4rem card preview and a 14rem full view. Two limits pick the number:
 * a face never takes more than a third of the plot's height, and the plot must
 * be able to absorb the WORST case of {@link stackLabels}' ladder — every
 * member's most recent day landing on the same spot, which needs `count - 1`
 * rungs of clearance. Where that leaves nothing legible (a card-sized plot, or
 * a circle far larger than the chart is tall) it answers 0 and the faces live
 * only in the strip below, which is a real answer and not a failure: a 16px
 * face is a smudge, and a smudge identifies nobody.
 */
export function avatarDiameter(plotHeight: number, count: number): number {
	if (!Number.isFinite(plotHeight) || plotHeight < AVATAR_MIN_PLOT_HEIGHT) return 0;
	if (!Number.isInteger(count) || count <= 0) return 0;
	const lanes = Math.max(1, count - 1);
	const size = Math.min(
		AVATAR_MAX_SIZE,
		Math.floor(plotHeight / 3),
		Math.floor(plotHeight / lanes) - AVATAR_GAP
	);
	return size >= AVATAR_MIN_SIZE ? size : 0;
}

/** Where a member's face wants to go: the pixel their line ends on. */
export interface AvatarAnchor {
	userId: string;
	x: number;
	y: number;
}

/** Where it actually goes once its neighbours have had their say. */
export interface PlacedAvatar {
	userId: string;
	/** Centre of the face. */
	cx: number;
	cy: number;
	/** The point it belongs to — the other end of the leader line. */
	ax: number;
	ay: number;
	/** True when crowding moved it off its own point, so the renderer draws the
	 *  leader that says which line it came from. */
	nudged: boolean;
}

/**
 * Place member faces at the ends of their lines without letting them overprint.
 *
 * Anchored on each member's most recent logged day, so a face sits where that
 * person's line actually stops rather than in a column at the edge — somebody
 * who last logged on the 6th is found on the 6th. Crowding is resolved through
 * {@link stackLabels}' two-dimensional form, the same helper the day markers
 * use, so there is one overlap rule in this file and not two.
 *
 * `cx` is pulled inside the plot by half a face so the rightmost member never
 * covers the axis numbers in the gutter, and that pull happens BEFORE the
 * stacking rather than after — two members two-thirds of a face apart in x need
 * no lift, but if one of them is then dragged in off the edge they end up
 * overlapping anyway. Stacking on where the face really lands is the only
 * version that holds.
 *
 * Input order is restored on the way out; the chart never reorders members, not
 * even the ones it is only drawing.
 *
 * The invariant, and what the tests check: no two faces are within `size` of
 * each other in both axes at once.
 */
export function placeAvatars(
	anchors: readonly AvatarAnchor[],
	opts: { width: number; size: number }
): PlacedAvatar[] {
	const { width, size } = opts;
	if (size <= 0) return [];
	const pitch = size + AVATAR_GAP;
	const half = size / 2;
	const right = Math.max(half, width - half);
	const drawn = anchors.map((a) => ({ ...a, cx: Math.min(Math.max(a.x, half), right) }));
	const placed = stackLabels(drawn, (a) => a.cx, pitch, {
		yOf: (a) => a.y,
		step: pitch,
		minRise: pitch
	});
	const rowOf = new Map(placed.map((p) => [p.item.userId, p.row] as const));
	return drawn.map((a) => {
		const row = rowOf.get(a.userId) ?? 0;
		return {
			userId: a.userId,
			cx: a.cx,
			cy: a.y + rowOffset(row, pitch),
			ax: a.x,
			ay: a.y,
			nudged: row !== 0
		};
	});
}

/**
 * Up to two uppercase initials, for a member with no photo.
 *
 * Not an import: `initialsFromName` in `@pendi/app-core` is the same idea, but
 * that package depends on this one and the arrow cannot point back. Deliberately
 * the same shape as the copy in `AvatarChip`, down to the friendly face when
 * there is nothing to derive — a nameless member still gets a legible glyph
 * rather than an empty circle.
 */
export function initials(name: string | null | undefined): string {
	return (
		(name ?? '')
			.trim()
			.split(/\s+/)
			.map((s) => [...s][0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂'
	);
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
 * **`members` is who is VISIBLE; `memberCount` is how many series the chart was
 * given.** The two differ exactly when the reader has toggled somebody off, and
 * the empty case has to tell those apart: a chart whose members are all hidden
 * must not tell a screen-reader user that nobody has logged anything, while the
 * visible overlay says they are merely tucked away. Two modalities disagreeing
 * about what is true is worse than either message alone.
 *
 * Neither number is the size of the comparison. A member may join to WATCH
 * (`ComparisonMemberKind`), binding no tracker and contributing no series, so
 * nothing here may be phrased as a count of who is in it — hence "nobody has
 * picked a tracker" rather than "nobody has joined" for the empty case.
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
			: 'Nobody has picked a tracker for this comparison yet.';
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
