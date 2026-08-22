/**
 * The geometry behind `comparison-chart.svelte` — day bucketing, path
 * segmentation and bridging, off-scale routing, label and face placement.
 * `docs/COMPARISONS.md` is the doc of record; §"Two axes, and a percentage is
 * never printed" and §"Drawing rules the wire shape cannot enforce" are the
 * rules this module is the single implementation of.
 *
 * It computes NO statistics: the band, `typical`/`total` and `aboveAxis` all
 * arrive already decided by `robustBand`/`median` in `@pendi/types`, and
 * re-deriving any of them here would let the chart and the API disagree about
 * the same person.
 *
 * Every number a human reads — `PlotPoint.value`, `OffScaleMember.typical`,
 * every string {@link describeChart} builds — is RAW and in its owner's own
 * unit on BOTH axes. A fraction is how tall something is drawn and has no
 * printed or spoken form at all.
 */

import { parseDate } from '@internationalized/date';
import {
	GOAL_HEADROOM_SCALE,
	type ComparisonAxis,
	type ComparisonOutlierPoint
} from '@pendi/types';
import { COMPARISON_PALETTE } from './comparison-palette.js';

/** Re-exported, never redeclared — `@pendi/app-core` needs the identical tokens
 *  in the identical order, and a second copy here is one neither package's tests
 *  could see drift in. */
export { COMPARISON_PALETTE };

/**
 * The palette entry for a member at `index`, wrapping past the end.
 *
 * POSITIONAL, and blind to who is looking — a floor for a series that arrived
 * with no `color`, not a second opinion. The viewer-aware assignment (slot 0
 * reserved for whoever is reading) is `seriesColors` in `@pendi/app-core`, and
 * the two disagree whenever the viewer is not first, so every surface passes
 * explicit colours.
 */
export function paletteColor(index: number): string {
	const n = COMPARISON_PALETTE.length;
	// A negative index is a caller bug, not a reason to hand back `undefined`.
	return COMPARISON_PALETTE[((index % n) + n) % n];
}

/**
 * Every ISO day in `[from, to]` inclusive, ascending.
 *
 * `@internationalized/date` rather than `Date` arithmetic: a `+86400000` walk
 * crosses a DST boundary and starts emitting the same calendar day twice (or
 * skipping one), silently shifting every point after it. Returns `[]` for an
 * inverted or unparseable window, so a bad one renders an empty chart instead
 * of throwing inside a template.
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

/**
 * A goal that can actually be divided by, or nothing at all.
 *
 * An ABSENT goal is a first-class answer rather than a failure, and so is a
 * target of ZERO — an abstinence goal is a real thing to have set and cannot be
 * a denominator. A payload reaching here with 0, a negative or a NaN falls back
 * to raw numbers rather than dividing by it.
 */
function usableGoal(goal: number | undefined): number | undefined {
	return typeof goal === 'number' && Number.isFinite(goal) && goal > 0 ? goal : undefined;
}

/** A number a scale can actually be built from — 0 for anything that is not. */
function finite(n: number | undefined | null): number {
	return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/**
 * Whether this member puts anything on the plot at all — exactly the test
 * {@link toSegments} applies day by day, so "drawable" here and "has a line"
 * there can never come apart.
 *
 * "No days" and "no goal" are separate questions and neither implies the other:
 * `memberCriterion` (`@pendi/types`) hands a member with a DELETED tracker the
 * comparison's shared default, so they can hold a goal while drawing nothing.
 */
function hasDrawableDays(counts: Record<string, number> | undefined): boolean {
	if (!counts) return false;
	for (const value of Object.values(counts)) {
		if (typeof value === 'number' && Number.isFinite(value) && value > 0) return true;
	}
	return false;
}

/** What the chart is drawing, and how tall it is. See {@link resolveAxis}. */
export interface PlotAxis {
	/**
	 * True when every height on this chart is a multiple of its OWN owner's
	 * daily goal, so a finished day is the same height for everybody whatever
	 * they measure it in.
	 */
	fraction: boolean;
	/** The y-domain top, in whatever units `fraction` says the chart is in. The
	 *  goal line therefore sits at `1 / axisMax` of the height and DESCENDS as a
	 *  group overshoots — never assume the floor case (`GOAL_HEADROOM_SCALE`). */
	axisMax: number;
	/**
	 * The shared target line's value, or NULL where no such line may be drawn.
	 *
	 * Null rather than "the caller remembers not to draw it": `target` is a raw
	 * amount, and there is no raw amount that means anything on an axis of
	 * goal-fractions.
	 */
	target: number | null;
	/**
	 * Whether the band's four numbers are in the units this chart is drawing, and
	 * so whether the shading, the centre line and the axis rail may carry a
	 * number at all. Keyed off the BAND's stamp rather than off `fraction`: where
	 * the gate below vetoed fraction mode the band's numbers are still normalised,
	 * and painting them as raw amounts would be a straightforward lie.
	 * (`docs/COMPARISONS.md` §"The band is computed in fraction mode, and
	 * deliberately not drawn" is the other half of the reason.)
	 */
	bandDrawable: boolean;
	/**
	 * Whether the 1.0 goal line may be drawn.
	 *
	 * Implied by `fraction` on today's gate, and a separate field ON PURPOSE: "may
	 * this chart be drawn in goal-fractions" and "is there a goal to label a line
	 * with" are different questions that only happen to share an answer. Loosen
	 * the gate and they part immediately, the failure being a line labelled "goal"
	 * that refers to nothing in the payload.
	 */
	goalLine: boolean;
}

/**
 * Which of the two axes this chart is on, how tall it is, and what may be drawn
 * against it. The single place that decision is made; `docs/COMPARISONS.md`
 * §"Two axes, and a percentage is never printed" is the argument.
 *
 * A VETO CONJOINED WITH THE BAND'S STAMP, NEVER A PROMOTION. It can only turn a
 * fraction band into a value chart; nothing here draws goal-fractions the band
 * did not ask for. The asymmetry is what makes disagreeing with the server safe:
 * the reverse would paint a normalised band's numbers as raw amounts.
 *
 * Gate on the series the chart was GIVEN, never on the visible subset — the band
 * arrives computed, so letting a legend toggle flip the axis would hand a
 * value-space band to a fraction-space chart the moment a reader hid the one
 * member without a goal.
 *
 * `band.axis` absent reads as `value`, matching the wire default.
 */
export function resolveAxis(input: {
	band: { axisMax: number; axis?: ComparisonAxis };
	/** Everyone the chart was given — NOT the currently visible subset. */
	series: readonly { goal?: number; counts?: Record<string, number> }[];
	/** The comparison's shared daily amount, in raw units. */
	target?: number;
}): PlotAxis {
	const { band, series, target } = input;
	// Only members who put a line on the plot get a vote: counting a deleted
	// tracker would let one deletion hold a whole group on the raw axis forever,
	// and a member with no line cannot be mis-positioned by a goal they lack.
	// `length > 0` is a live path, not ceremony around `every` — the server gates
	// on whether a member's TRACKER exists, this on whether they have DAYS, so an
	// ordinary payload (goals everywhere, nobody logged this window) reaches here
	// stamped `fraction` with nothing to draw. Goal-fractions over no goals is a
	// 1.0 line referring to nobody.
	const drawable = series.filter((s) => hasDrawableDays(s.counts));
	const fraction =
		band.axis === 'fraction' &&
		drawable.length > 0 &&
		drawable.every((s) => usableGoal(s.goal) !== undefined);
	// A non-finite `axisMax` or `target` is a broken payload rather than a
	// request for an infinite axis; the floors below are what rescue it.
	const top = finite(band.axisMax);
	const shared = Math.max(0, finite(target));
	return {
		fraction,
		// `target` is VALUE-SPACE ONLY and must stay out of the fraction branch: a
		// raw 12 taken as `Math.max` against a fraction axis of 1.25 returns an axis
		// ten times too tall, on which every finished day is a stub.
		axisMax: fraction ? Math.max(top, GOAL_HEADROOM_SCALE) : Math.max(top, shared, 1),
		target: fraction || target == null ? null : target,
		bandDrawable: band.axis !== 'fraction',
		goalLine: fraction && series.some((s) => usableGoal(s.goal) !== undefined)
	};
}

/** One plotted day. `x` is the day's index in the window. */
export interface PlotPoint {
	x: number;
	/** The height the line is drawn at, clamped to `axisMax`. Never a number
	 *  anybody reads. */
	y: number;
	/** What the member logged — RAW, in their own unit, in both modes, and the
	 *  number every label, tooltip and description prints. */
	value: number;
	/** True when the height exceeded the axis and `y` was pulled down to it. */
	clamped: boolean;
	day: string;
}

/**
 * Contiguous runs of LOGGED days, values clamped to `axisMax`.
 *
 * The gaps are the point: an absent day is un-logged, never a measured zero, so
 * the line BREAKS rather than diving to the floor and back (`docs/COMPARISONS.md`
 * §"Absence is not zero"). A stored `0` is read the same way as an absent key,
 * because that is what it means upstream.
 *
 * The SOLID half of a line only — a renderer wants {@link toTrack}, which adds
 * the bridges. `goal` selects fraction mode; the clamp is judged in the space
 * the axis is in, so a day is off-scale when `value / goal` clears `axisMax`,
 * not when the raw number does.
 */
export function toSegments(
	counts: Record<string, number>,
	days: string[],
	axisMax: number,
	goal?: number
): PlotPoint[][] {
	// 1 in value mode, so the two axes are one code path and a height can never
	// be computed two different ways.
	const divisor = usableGoal(goal) ?? 1;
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
		const height = value / divisor;
		run.push({
			x,
			y: Math.min(height, axisMax),
			value,
			clamped: height > axisMax,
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
 * Connecting the dots and drawing the line down to zero across a gap are not the
 * same fix, and only the first is honest — nothing here invents a value for an
 * un-logged day. A BRIDGE carries how many days it skipped so the renderer can
 * draw the reader's own inference as visibly less than a measurement.
 *
 * REACHING THE GOAL IS NOT AN EVENT. A day at the goal produces exactly the
 * point a day short of it does, same fields and same shape, so no renderer
 * downstream can find a completion to reward (`docs/COMPARISONS.md` §"Nothing is
 * paid out for reaching the goal line").
 */
export function toTrack(
	counts: Record<string, number>,
	days: string[],
	axisMax: number,
	goal?: number
): PlotTrack {
	const runs = toSegments(counts, days, axisMax, goal);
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
	/** Days that stand out for someone whose ordinary day fits on the axis. */
	dayMarkers: ComparisonOutlierPoint[];
	/**
	 * Members drawn once, off-scale, in the order they appear in `series`. Their
	 * points are DISCARDED rather than returned: a caller who had them would draw
	 * the thirty per-day badges this split exists to prevent.
	 */
	offScale: OffScaleMember[];
}

/**
 * Split `outlierPoints` into the two things it is really carrying — the single
 * place that decision is made (`docs/COMPARISONS.md` §"Drawing rules the wire
 * shape cannot enforce").
 *
 * A point whose `userId` is not in `series` (a member who left mid-window, a
 * stale payload) is DROPPED rather than drawn anonymously: an unattributable
 * marker is a number hovering over the chart accusing nobody in particular.
 * Hidden members are filtered by the caller through `series`, so a legend toggle
 * removes somebody's rail and their markers together.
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
	/**
	 * Flat form: 0 is the row nearest the axis, each step one label-height up,
	 * and the caller multiplies it out.
	 *
	 * {@link StackRise} form: 0 if the label sits on its own anchor and 1 if
	 * anything moved it — NOT a rung index. That form settles on positions no
	 * ladder rung describes, and {@link PlacedLabel.y} is the only answer.
	 */
	row: number;
	/** Where the label actually landed on the rise axis. Set ONLY by the
	 *  {@link StackRise} form, and the value to draw at — deriving one from `row`
	 *  reproduces the escape `bounds` exists to prevent. */
	y?: number;
}

/**
 * Rung `row` of the ladder the {@link StackRise} form tries first, in pixels
 * off the anchor. Rungs ALTERNATE — 0 stays put, 1 up, 2 down, 3 twice up — so a
 * face pinned to a line along the top of the plot spreads downward rather than
 * marching off the edge it started nearest.
 *
 * ALTERNATING IS NOT CONTAINMENT: this decides which positions are OFFERED and
 * in what order, never which is taken. {@link StackRise.bounds} is what keeps a
 * label inside its box. The flat form does not use this at all.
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
	/**
	 * The box the labels may not leave, on the rise axis. When nothing inside it
	 * is free the label is pulled back to the nearest edge and allowed to sit
	 * closer to a neighbour than it would like — containment beats clearance,
	 * because both LayerCake layers are `overflow: visible` and an escaped face
	 * really does paint over the day rail and the name strip.
	 *
	 * Omitted means unbounded: right for the flat day-marker case, wrong for
	 * anything anchored inside a box.
	 */
	bounds?: { min: number; max: number };
}

/**
 * Stack labels into rows so two of them close together never overprint. Greedy,
 * left-to-right, deterministic — equal x values keep their input order, so a
 * re-render never reshuffles the rows under the reader.
 *
 * Without `rise`, "too close" is only a question about x. With it, two labels
 * contend only when they are close in BOTH axes, and the test is against PLACED
 * positions rather than anchors: three faces 14px apart each clear their
 * neighbour by ANCHOR, and the third lands on the second once the second has
 * been lifted.
 *
 * A caller drawing into a box MUST pass {@link StackRise.bounds}. No arithmetic
 * about the ladder's SPAN substitutes — the span says how far apart the rungs
 * are and nothing about where they sit.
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

	const lo = rise.bounds?.min ?? Number.NEGATIVE_INFINITY;
	const hi = rise.bounds?.max ?? Number.POSITIVE_INFINITY;
	// Pixels, not exact reals: a candidate placed at exactly `minRise` from its
	// neighbour must read as clear, and float subtraction does not always agree.
	const EPS = 1e-9;
	const taken: { x: number; y: number }[] = [];
	for (const entry of ordered) {
		// The ladder climbs from the anchor pulled INSIDE the box, not the raw
		// anchor: a member whose last day sat on the axis top is half a face above
		// the legal range, and climbing from there makes rung 0 illegal and throws
		// the face a whole rung off its own line.
		const base = Math.min(Math.max(rise.yOf(entry.item), lo), hi);
		const near = taken.filter((t) => Math.abs(t.x - entry.x) < minGap);
		const free = (at: number) =>
			at >= lo - EPS &&
			at <= hi + EPS &&
			near.every((t) => Math.abs(t.y - at) >= rise.minRise - EPS);

		// Two families of candidate, and BOTH are needed: the ladder (whole `step`s
		// off the anchor, which keeps a cluster on one lattice), and the box edges
		// plus one `minRise` either side of somebody already placed. The ladder
		// alone cannot be made enough — each label climbs a lattice pinned to its
		// OWN anchor, so two labels a few pixels apart climb lattices out of phase
		// and one can exhaust every rung while legal room sits between two of them.
		// The second family is where the gaps are, and what makes
		// {@link avatarDiameter}'s sizing guarantee real.
		const cap = 2 * ordered.length + 1;
		const candidates: number[] = [];
		// Only when there IS an edge. An unbounded caller would otherwise sort a
		// list containing ±Infinity, and `Infinity - Infinity` is NaN, which makes
		// the comparator incoherent and the whole order arbitrary.
		if (Number.isFinite(lo)) candidates.push(lo);
		if (Number.isFinite(hi)) candidates.push(hi);
		for (let k = 0; k < cap; k++) candidates.push(base + rowOffset(k, rise.step));
		for (const t of near) candidates.push(t.y - rise.minRise, t.y + rise.minRise);
		// Nearest wins; a tie goes to the smaller y, so a label with room on both
		// sides always rises, and a re-render never reshuffles.
		candidates.sort((a, b) => Math.abs(a - base) - Math.abs(b - base) || a - b);

		let y = base;
		let settled = false;
		for (const at of candidates) {
			if (!free(at)) continue;
			y = at;
			settled = true;
			break;
		}

		// Nothing clears everybody — a genuinely full plot. Containment is still not
		// negotiable, so the label stays in the box and takes the roomiest spot it
		// can reach: a pair sitting closer than they would like beats two labels on
		// the same pixel, which is what falling back to the anchor gives.
		if (!settled) {
			const clearance = (at: number) =>
				near.reduce((least, t) => Math.min(least, Math.abs(t.y - at)), Number.POSITIVE_INFINITY);
			const inBox = candidates.filter((at) => at >= lo - EPS && at <= hi + EPS);
			for (const at of inBox) if (clearance(at) > clearance(y)) y = at;
			y = Math.min(Math.max(y, lo), hi);
		}

		taken.push({ x: entry.x, y });
		placed.push({ item: entry.item, row: y === base ? 0 : 1, y });
	}
	return placed;
}

/** Room a plot must keep for itself, however much chrome wants the space. */
export const PLOT_MIN_HEIGHT = 24;

/**
 * How much of the chart's top chrome a box this tall can actually host.
 *
 * The off-scale rails and day-marker numbers live in the plot's TOP PADDING, and
 * LayerCake DOES NOT CLAMP: ask for more than the box has and it hands `yScale`
 * a range like `[-3, 0]`, inverting the axis into the padding band. Two
 * off-scale members on a 4rem card reaches that.
 *
 * The bands are therefore all-or-nothing — three of five rails would say two
 * members are on the axis when they are not. Dropping them loses only the
 * printed number; the strip under the chart still flags every off-scale member.
 *
 * `boxHeight` of 0 means "not measured yet" and asks for everything. Every other
 * answer satisfies `boxHeight - padTop - padBottom >= 0`.
 */
export function fitChrome(input: {
	/** Measured height of the plot container, or 0 before the first measure. */
	boxHeight: number;
	/** Room the off-scale rails want. */
	railBand: number;
	/** Room the day-marker numbers want. */
	markerBand: number;
	/** Padding above the plot before any band. */
	basePad?: number;
	/** Room the day rail wants underneath. */
	padBottom?: number;
	/** What the plot refuses to shrink below. */
	minPlot?: number;
}): { padTop: number; padBottom: number; bands: boolean } {
	const {
		boxHeight,
		railBand,
		markerBand,
		basePad = 10,
		padBottom = 17,
		minPlot = PLOT_MIN_HEIGHT
	} = input;
	const want = basePad + railBand + markerBand;
	if (!Number.isFinite(boxHeight) || boxHeight <= 0)
		return { padTop: want, padBottom, bands: true };
	const bottom = Math.min(padBottom, boxHeight);
	const forTop = boxHeight - bottom;
	if (want + minPlot <= forTop) return { padTop: want, padBottom: bottom, bands: true };
	return {
		padTop: Math.max(0, Math.min(basePad, forTop - minPlot)),
		padBottom: bottom,
		bands: false
	};
}

/** How big a face may be, and how little room is worth drawing one in. */
export const AVATAR_MIN_SIZE = 16;
export const AVATAR_MAX_SIZE = 26;
/** Below this plot height the faces move to the strip under the chart. */
export const AVATAR_MIN_PLOT_HEIGHT = 72;
/** Breathing room between two faces, and between a face and the axis numbers. */
export const AVATAR_GAP = 2;

/**
 * Whether a plot this tall can host faces at all.
 *
 * Independent of how many members are anchored IN the plot: the off-scale rails
 * carry faces too and live in the top padding, so gating on the in-plot anchor
 * count strips the faces off the rails of a comparison where everybody is
 * off-scale.
 */
export function fitsFaces(plotHeight: number): boolean {
	return Number.isFinite(plotHeight) && plotHeight >= AVATAR_MIN_PLOT_HEIGHT;
}

/**
 * The face diameter this plot can host for `count` line ends, or 0 for none.
 *
 * Two limits: a face never takes more than a third of the plot's height, and the
 * plot must absorb the WORST case of {@link stackLabels}' ladder — every
 * member's most recent day landing on the same spot.
 *
 * That second limit is `count + 1` faces wide, NOT `count`, and the extra one is
 * not padding. A ladder climbing from an anchor inside a window of
 * `plotHeight − size` reaches `⌊(hi−anchor)/pitch⌋ + ⌊(anchor−lo)/pitch⌋ + 1`
 * rungs, and the two floors throw away up to two rungs between them whenever the
 * anchor is off the lattice — so `count − 1` rungs of span leaves an off-centre
 * anchor one rung short.
 *
 * Below {@link AVATAR_MIN_SIZE} the answer is 0 and the faces live only in the
 * strip: a face shrunk past that floor stops reading as a face.
 */
export function avatarDiameter(plotHeight: number, count: number): number {
	if (!fitsFaces(plotHeight)) return 0;
	if (!Number.isInteger(count) || count <= 0) return 0;
	// (count+1)·size + count·gap <= plotHeight, solved for size.
	const ladderFit = Math.floor((plotHeight - AVATAR_GAP * count) / (count + 1));
	const size = Math.min(AVATAR_MAX_SIZE, Math.floor(plotHeight / 3), ladderFit);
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
 * The `cx` pull inside the plot happens BEFORE the stacking, not after: two
 * members two-thirds of a face apart in x need no lift, but overlap anyway once
 * one of them is dragged in off the edge.
 *
 * Two invariants, and what the tests check: every face lies wholly inside the
 * plot box, and no two faces are within `size` of each other in both axes at
 * once. Where the box is too small for both, containment wins. Input order is
 * restored on the way out.
 */
export function placeAvatars(
	anchors: readonly AvatarAnchor[],
	opts: { width: number; height: number; size: number }
): PlacedAvatar[] {
	const { width, height, size } = opts;
	if (size <= 0) return [];
	const pitch = size + AVATAR_GAP;
	const half = size / 2;
	const right = Math.max(half, width - half);
	const bottom = Math.max(half, height - half);
	const drawn = anchors.map((a) => ({ ...a, cx: Math.min(Math.max(a.x, half), right) }));
	const placed = stackLabels(drawn, (a) => a.cx, pitch, {
		yOf: (a) => a.y,
		step: pitch,
		minRise: pitch,
		bounds: { min: half, max: bottom }
	});
	const cyOf = new Map(placed.map((p) => [p.item.userId, p.y ?? p.item.y] as const));
	return drawn.map((a) => {
		const cy = cyOf.get(a.userId) ?? a.y;
		return {
			userId: a.userId,
			cx: a.cx,
			cy,
			ax: a.x,
			ay: a.y,
			nudged: cy !== a.y
		};
	});
}

/**
 * Up to two uppercase initials, for a member with no photo.
 *
 * NOT an import: `initialsFromName` (`@pendi/app-core`) is the same idea, but
 * that package depends on this one and the arrow cannot point back.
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
 * Flat prose with NO ORDERING CLAIM: members are described in the order given,
 * never sorted by value, and nobody is called ahead or behind.
 *
 * `members` is who is VISIBLE; `memberCount` is how many series the chart was
 * given. The empty case has to tell those apart — a chart whose members are all
 * hidden must not tell a screen-reader user that nobody has logged anything
 * while the visible overlay says they are merely tucked away. Neither number is
 * the size of the comparison: a member may join to WATCH, binding no tracker, so
 * nothing here may be phrased as a count of who is in it.
 *
 * It names whatever the chart is actually measured against and nothing else — a
 * shared goal and the band in value mode, each member's own goal in fraction
 * mode, where neither is drawn. Two modalities describing different charts is
 * worse than either alone.
 */
export function describeChart(input: {
	/** The members actually drawn right now. */
	members: readonly {
		label: string;
		typical: number;
		total: number;
		aboveAxis: boolean;
		/** This member's own unit. Falls back to `unit` where they name none. */
		unit?: string;
		/** This member's own daily goal, spoken only in fraction mode. */
		goal?: number;
	}[];
	/**
	 * How many series the chart was GIVEN, hidden included — NOT the roster count,
	 * which also counts watchers who appear in no series at all and would call a
	 * comparison of one participant and four watchers "five hidden". Omitted means
	 * nobody is hidden.
	 */
	memberCount?: number;
	/** The group's ordinary range. Omit where the band's numbers are not in the
	 *  units the chart is drawing — {@link PlotAxis.bandDrawable} is that
	 *  question. */
	band?: { low: number; high: number };
	/** The comparison's shared unit — the fallback for a member who names none. */
	unit?: string;
	target?: number;
	dayCount: number;
	/** Whether the chart is drawn in goal-fractions; see {@link resolveAxis}. */
	fraction?: boolean;
}): string {
	const { members, memberCount, band, unit, target, dayCount, fraction = false } = input;
	const suffix = (u: string | undefined): string => {
		const named = u !== undefined && u.trim().length > 0 ? u : undefined;
		return named ? ` ${named}` : '';
	};
	const shared = suffix(unit);
	const days = `${dayCount} day${dayCount === 1 ? '' : 's'}`;
	if (!members.length) {
		return (memberCount ?? members.length) > 0
			? 'Every line in this chart is hidden right now — pick a name to show them again.'
			: 'Nobody has picked a tracker for this comparison yet.';
	}

	const parts = members.map((m) => {
		// Their own unit, never the group's, and never converted into it: a
		// criterion is a pair, and three is only three in litres.
		const u = suffix(m.unit ?? unit);
		const logged = m.typical > 0;
		const typical = logged ? `typically ${m.typical}${u} a day` : 'nothing logged yet';
		// Only where there are days to measure against it. Attaching a goal to
		// somebody who has logged nothing turns an absence into a shortfall, and
		// absence is absence.
		const goal = fraction && logged && m.goal != null ? `, goal ${m.goal}${u} a day` : '';
		const above = m.aboveAxis ? ', above the range this chart draws' : '';
		return `${m.label}: ${typical}, ${m.total}${u} in total${goal}${above}`;
	});
	const bandText =
		!fraction && band && band.high > 0
			? ` Most days across the group land between ${band.low} and ${band.high}${shared}.`
			: '';
	const targetText =
		!fraction && target != null ? ` The shared goal is ${target}${shared} a day.` : '';
	return `Over ${days} — ${parts.join('; ')}.${bandText}${targetText}`;
}
