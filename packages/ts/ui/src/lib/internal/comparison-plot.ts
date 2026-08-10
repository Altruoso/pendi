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
 *
 * **THERE ARE TWO AXES HERE, AND THE DIVISION LIVES ONLY IN THE GEOMETRY.**
 * `ComparisonBand.axis` decides which (see `ComparisonAxis` in `@pendi/types`,
 * where the whole argument is): raw VALUES, everybody on one axis, honest only
 * when everybody is counting the same thing; or FRACTIONS of each member's OWN
 * daily goal, where a finished day is the same height whatever it is measured
 * in, so eight of twelve cups sits exactly where three of eight litres does and
 * neither was converted into the other. {@link resolveAxis} is the single place
 * that decision is made, and {@link toTrack} is the single place a raw number
 * becomes a height.
 *
 * What does NOT change with the axis is every number a human reads. `value` on
 * a {@link PlotPoint}, `typical` on an {@link OffScaleMember},
 * `ComparisonOutlierPoint.value` and every string {@link describeChart} builds
 * are RAW and in their owner's own unit, in both modes. The fraction is how
 * tall something is drawn and nothing else — a chevron reads "20 cups", never a
 * share of anybody's day. That refusal is load-bearing rather than fussy: mixed
 * units are exactly what makes ranking impossible, and a printed share is
 * precisely what would put "Sam's at 120%, you're at 40%" back on the screen.
 */

import { parseDate } from '@internationalized/date';
import {
	GOAL_HEADROOM_SCALE,
	type ComparisonAxis,
	type ComparisonOutlierPoint
} from '@pendi/types';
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

/**
 * A goal that can actually be divided by, or nothing at all.
 *
 * `ComparisonMemberSeries.goal` is already `.positive().optional()` on the
 * wire, and an ABSENT goal is a first-class answer rather than a failure — a
 * target of zero (an abstinence goal) resolves to no goal at all, because it is
 * a real thing to have set and cannot be a denominator. This is the same
 * question asked defensively: a payload that reached here with a 0, a negative
 * or a NaN must fall back to drawing raw numbers, not divide by it.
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
 * The member it exists for is one with no days in the window: somebody whose
 * bound tracker has been deleted, or who simply has not logged. They are still
 * in the comparison and still in the strip, and they draw nothing.
 *
 * Note that "no days" and "no goal" are separate questions and neither implies
 * the other. `memberCriterion` in `@pendi/types` hands a member with a DELETED
 * tracker the comparison's shared default (its rule 4), so they can hold a goal
 * while drawing nothing at all — which is why this asks about days and says
 * nothing about goals.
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
	/** The y-domain top, in whatever units `fraction` says the chart is in. */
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
	 * Whether the band's own four numbers are in the units this chart is drawing
	 * — and so whether the shading, the centre line and the axis rail may carry
	 * a number at all.
	 *
	 * False for a fraction band in BOTH of its cases, for two different reasons
	 * that happen to agree. Drawn in fraction mode, the shading would say "how
	 * far through their own day most people get", which is a follow-through
	 * distribution and makes "my days land below the band" the reading that
	 * `ComparisonMemberSeries.aboveAxis` refuses to allow; the 1.0 goal line does
	 * its reference job instead. And where the gate REFUSED fraction mode, the
	 * band's numbers are in a space the chart is no longer drawing in, so
	 * painting them as raw amounts would be a straightforward lie.
	 */
	bandDrawable: boolean;
	/**
	 * Whether the 1.0 goal line may be drawn — fraction mode, plus at least one
	 * member who actually HOLDS a goal.
	 *
	 * **Currently implied by `fraction`, and kept anyway.** The gate below refuses
	 * fraction mode unless at least one drawable member has a usable goal, so
	 * there is no input that separates the two today. It stays a field because
	 * "may this chart be drawn in goal-fractions" and "is there a goal to label a
	 * line with" are different questions that happen to share an answer: loosen
	 * the gate later — readmit the vacuous case, admit a member with no days and
	 * no goal — and the two come apart immediately, with the failure being a line
	 * labelled "goal" that refers to nothing in the payload. A separate field
	 * costs one boolean; rediscovering that is a bug report.
	 */
	goalLine: boolean;
}

/**
 * Which of the two axes this chart is on, how tall it is, and what may be drawn
 * against it. The single place that decision is made.
 *
 * **The band's stamp chooses the axis; the series can only veto it.** Fraction
 * mode is all-or-nothing — every member the chart can actually DRAW needs a
 * resolved goal, because somebody who has set none is not dropped from the
 * picture so the others can have a tidier axis. The whole chart falls back to
 * raw values instead, and nobody is exiled for not having a goal.
 *
 * **A member with nothing to draw is not part of that vote**, and leaving them
 * out is the difference between a working feature and one that decays. Somebody
 * whose bound tracker was deleted has no days in the window, so counting them
 * would let a single deletion hold an entire group on the raw axis forever —
 * and there is nothing to gain for it, because a member with no line cannot be
 * mis-positioned by a goal they may not have.
 *
 * **This is a VETO conjoined with the stamp, never a promotion.** It can only
 * turn a fraction band into a value chart; nothing here can draw goal-fractions
 * that the band did not ask for. That asymmetry is what makes disagreeing with
 * the server safe in one direction only — and the direction that matters, since
 * vetoing a band the server stamped `fraction` would paint that band's
 * normalised numbers as raw amounts.
 *
 * **The vacuous case — nobody drawable — is `value`, and that is a decision
 * rather than a fallout.** `ComparisonBand` describes fraction mode as each
 * contributor's days divided by their own goal, a normalisation that did not and
 * could not happen over an empty set, and the stamp's one renderer-visible
 * consequence would be a 1.0 "finished day" line with no finished day under it.
 * `ComparisonAxis` names value mode the fallback for "no goal to be a fraction
 * of", and nothing to draw is the furthest case of it.
 *
 * **`length > 0` is a LIVE path, not a defensive one, because the server counts
 * a different set.** The API's gate asks whether a member's bound TRACKER is
 * still there; this one asks whether they have DAYS. Days require a tracker that
 * exists and could be read, so the set gated on here is a SUBSET of the one the
 * server gated on — which is what keeps the disagreement one-directional and so
 * keeps the veto safe. The two come apart on an ordinary payload: everybody's
 * tracker live and carrying a goal, and nobody having logged inside this window.
 * The server stamps `fraction` on that quite correctly — it has goals, and an
 * axis that could not accommodate the day somebody logs tomorrow would have to
 * move the moment they did — and the chart still has nothing to draw and reads
 * `value`.
 *
 * That divergence is not a fault to repair on either side. With no line on the
 * plot the two axes are indistinguishable, `bandDrawable` is already false for
 * any fraction band so none of its normalised numbers can be painted as raw
 * amounts, and `value` is the reading that declines to label a goal line on a
 * chart where nobody has a day.
 *
 * Gate on the series the chart was GIVEN, never on the ones currently visible.
 * The band arrives computed and is never re-derived from who is toggled on, so
 * letting a legend toggle flip the axis would hand a value-space band to a
 * fraction-space chart the moment a reader hid the one member without a goal.
 *
 * **`target` is value-space only, and fraction mode ignores it — including
 * inside this expression.** That is the single most likely composition bug in
 * the whole feature: a fraction band whose `axisMax` is 1.25 meeting a raw
 * `target` of 12 would take `Math.max` and hand back an axis ten times too tall,
 * on which every member's finished day is drawn at 8% of the height. In fraction
 * space the floor is `GOAL_HEADROOM_SCALE`, there is nothing raw to clear, and
 * the returned `target` is null so no caller can draw the line either.
 *
 * **`axisMax` is passed through untouched above the floor, and that is what
 * makes the goal line DESCEND.** It sits at `1 / axisMax` of the height: 80% for
 * a group at or under their goals, 45% at twice them, 30% at three times, 9% at
 * ten. Read `1 / axisMax`; never assume 80%. Pinning the line would mean the
 * axis stops at 1.25 whatever people log, which clamps and marks every member of
 * an overshooting group every day — see `GOAL_HEADROOM_SCALE` in
 * `@pendi/types`, which has the table and the argument.
 *
 * `band.axis` is optional here and absent reads as `value`, matching the wire
 * default: a payload written before fraction mode existed means exactly what it
 * always meant.
 */
export function resolveAxis(input: {
	band: { axisMax: number; axis?: ComparisonAxis };
	/** Everyone the chart was given — NOT the currently visible subset. */
	series: readonly { goal?: number; counts?: Record<string, number> }[];
	/** The comparison's shared daily amount, in raw units. */
	target?: number;
}): PlotAxis {
	const { band, series, target } = input;
	// Only the members who put a line on the plot get a vote; see above for the
	// deleted tracker this excludes and why counting it would be worse. The
	// non-empty check is not ceremony around `every`: with nobody drawable there
	// is no goal in play at all, and goal-fractions over no goals is a 1.0 line
	// referring to nobody.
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
		axisMax: fraction ? Math.max(top, GOAL_HEADROOM_SCALE) : Math.max(top, shared, 1),
		target: fraction || target == null ? null : target,
		bandDrawable: band.axis !== 'fraction',
		goalLine: fraction && series.some((s) => usableGoal(s.goal) !== undefined)
	};
}

/** One plotted day: `x` is the day's index in the window, `y` the height the */
/*  path uses (clamped to the axis), `value` the real number logged. */
export interface PlotPoint {
	x: number;
	/**
	 * The height the line is drawn at, clamped to `axisMax`: the raw value in
	 * value mode, and the raw value over this member's OWN goal in fraction mode.
	 * Never a number anybody reads.
	 */
	y: number;
	/**
	 * What the member actually logged — RAW, in their own unit, in both modes.
	 * This is the number every label, tooltip and description prints. It equals
	 * `y` only in value mode and only where nothing was clamped.
	 */
	value: number;
	/** True when the height exceeded the axis and `y` was pulled down to it. */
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
 *
 * **`goal` is the whole of fraction mode.** Given one, every day is positioned
 * at `value / goal`, so a finished day lands on 1.0 whatever it was counted in
 * — and `value` keeps the raw number, because that is what gets printed. The
 * clamp is judged in the same space the axis is in, so a day is off-scale when
 * `value / goal` clears `axisMax`, not when the raw number does. Omitted (and,
 * defensively, zero or non-finite) means value mode: heights are the raw numbers
 * themselves.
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
 *
 * `goal` is this member's OWN daily goal in fraction mode and omitted in value
 * mode; see {@link toSegments}. **Reaching it is not an event.** A day at the
 * goal produces exactly the point a day short of it does and exactly the point a
 * day past it does — same fields, same shape, nothing set — so no renderer
 * downstream can find a completion to reward. That is deliberate: a chart
 * several people read is the one place a finished-day badge becomes a per-person
 * verdict rendered to an audience, and it would make the smallest goal the
 * winning move.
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
	/**
	 * Flat form: 0 is the row nearest the axis, each step one label-height up,
	 * and the caller multiplies it out.
	 *
	 * {@link StackRise} form: 0 if the label sits on its own anchor and 1 if
	 * anything moved it — NOT a rung index. The rise form settles on positions a
	 * ladder alone cannot reach, so no integer could describe where it ended up,
	 * and {@link PlacedLabel.y} is the only answer to that question.
	 */
	row: number;
	/**
	 * Where the label actually landed on the rise axis.
	 *
	 * Set ONLY by the {@link StackRise} form, and the value to draw at. Deriving
	 * a position from `row` instead reproduces exactly the escape `bounds` exists
	 * to prevent, and for the rise form there is nothing to derive it from.
	 */
	y?: number;
}

/**
 * Rung `row` of the ladder the {@link StackRise} form tries first, in pixels
 * off the anchor.
 *
 * Rungs ALTERNATE — 0 stays put, 1 goes up, 2 goes down, 3 goes twice up, and
 * so on. A one-directional ladder is fine for the day markers, which hang off
 * the ceiling and have the whole chart below them, but a face pinned to a line
 * running along the top of the plot has no room above it and plenty below.
 * Alternating offers both, so a crowded cluster spreads around its anchors
 * rather than marching off whichever edge it started nearest.
 *
 * **Alternating is not containment**, and reading it as such is how faces ended
 * up outside the plot: this decides which positions are OFFERED and in what
 * order, never which one is taken or where it lands. {@link StackRise.bounds}
 * is what keeps a label inside its box.
 *
 * The flat form does not use this at all — there, `row` is a row index the
 * caller multiplies out by its own label height.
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
	 * The box the labels may not leave, on the rise axis.
	 *
	 * A rung outside it is skipped rather than taken, and when NOTHING inside the
	 * box is free the label is pulled back to the nearest edge and allowed to sit
	 * closer to a neighbour than it would like. That order of preference is
	 * deliberate: a crowded face is still a face on the chart, while a face that
	 * left the plot paints over the day rail, the name strip, or whatever the
	 * page put above the chart — and both LayerCake layers are `overflow:
	 * visible`, so it really does paint there.
	 *
	 * Omitted means unbounded, which is right for the flat day-marker case and
	 * wrong for anything anchored inside a box.
	 */
	bounds?: { min: number; max: number };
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
 *
 * It also honours {@link StackRise.bounds}, and a caller drawing into a box must
 * pass them. Without them the ladder happily walks a label off the top or the
 * bottom of the plot — three anchors near an edge is enough — and no amount of
 * arithmetic about the ladder's SPAN prevents that, because the span says how
 * far apart the rungs are and nothing at all about where they sit.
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
		// The ladder climbs from the anchor pulled INSIDE the box, not from the
		// raw anchor. A member whose last day sat exactly on the axis top has an
		// anchor half a face above the legal range: climbing from there makes rung
		// 0 illegal and throws the face a whole rung away from its own line, when
		// the honest answer is the pixel at the edge.
		const base = Math.min(Math.max(rise.yOf(entry.item), lo), hi);
		const near = taken.filter((t) => Math.abs(t.x - entry.x) < minGap);
		const free = (at: number) =>
			at >= lo - EPS &&
			at <= hi + EPS &&
			near.every((t) => Math.abs(t.y - at) >= rise.minRise - EPS);

		// Every position worth considering, nearest to this label's own anchor
		// first. Two families, and BOTH are needed:
		//
		//  - the ladder, whole `step`s off the anchor, which keeps a crowded
		//    cluster evenly spaced and on one lattice;
		//  - the edges of the box, and one `minRise` either side of somebody
		//    already placed — the only places a gap can begin.
		//
		// The ladder alone is not enough and cannot be made enough. Each label
		// climbs a lattice pinned to its OWN anchor, so two labels a few pixels
		// apart climb lattices a few pixels out of phase: a label can exhaust
		// every rung while legal room sits between two of them, and the rung it
		// settles for can be so far out that it strands the label after it. The
		// second family is what makes {@link avatarDiameter}'s sizing guarantee
		// real — a window of `count * minRise` always leaves a gap, and this is
		// where the gaps are.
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

		// Nothing clears everybody. That happens on a genuinely full plot — every
		// member's last day on one day, values spread just wider than a label so
		// each of them pins its own position and the leftovers have nowhere legal
		// — and containment still is not negotiable, so the label stays in the box
		// and takes the roomiest spot it can reach. Better a pair sitting closer
		// than they would like than two labels on the same pixel, which is what
		// falling back to the anchor produced.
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
 * The off-scale rails and the day-marker numbers live in the plot's TOP PADDING,
 * so each one takes its room out of the plot rather than out of the page. Ask
 * for more than the box has and LayerCake does not clamp — it hands `yScale` a
 * range like `[-3, 0]`, which inverts the axis into the padding band and draws
 * a chart nobody can read. Two off-scale members on a 4rem card is enough to get
 * there, and `axisMax` is a percentile, so two heavy loggers both clearing it is
 * an ordinary Tuesday.
 *
 * So the bands are all-or-nothing and the plot wins. Partial bands would be
 * worse than none: drawing three of five rails says two members are on the axis
 * when they are not. When they are dropped, the strip under the chart still
 * flags every off-scale member and each unusual day still gets its chevron at
 * the ceiling — what is lost is the printed number, which is in both tooltips
 * and in the chart's description.
 *
 * `boxHeight` of 0 means "not measured yet", and asks for everything: the first
 * frame is not where this bites, and LayerCake draws nothing at zero height
 * anyway. Every other answer satisfies `boxHeight - padTop - padBottom >= 0`.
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
 * Deliberately independent of how many members are anchored IN the plot, because
 * the two questions are not the same one. The off-scale rails carry faces too,
 * and they live in the top padding rather than among the line ends — so gating
 * them on the in-plot anchor count means a comparison where everybody is
 * off-scale (or where the reader has toggled the on-axis members away) silently
 * strips the faces off the rails of the very people still being drawn.
 */
export function fitsFaces(plotHeight: number): boolean {
	return Number.isFinite(plotHeight) && plotHeight >= AVATAR_MIN_PLOT_HEIGHT;
}

/**
 * The face diameter this plot can host for `count` line ends, or 0 for none.
 *
 * Sized from the room available rather than fixed, because the same component
 * draws a 4rem card preview and a 14rem full view. Two limits pick the number:
 * a face never takes more than a third of the plot's height, and the plot must
 * be able to absorb the WORST case of {@link stackLabels}' ladder — every
 * member's most recent day landing on the same spot.
 *
 * That second limit is `count + 1` faces wide, not `count`, and the extra one is
 * not padding. The legal window for a face CENTRE is `plotHeight - size` tall,
 * and a ladder climbing from an anchor somewhere inside it reaches
 * `⌊(hi−anchor)/pitch⌋ + ⌊(anchor−lo)/pitch⌋ + 1` rungs — the two floors throw
 * away up to two rungs between them whenever the anchor does not sit on the
 * lattice. Asking only for `count − 1` rungs of span therefore leaves an
 * off-centre anchor one rung short, which is how nine faces at one value ended
 * up with the ninth having nowhere legal to go. One rung of slack makes the
 * count hold for every anchor position.
 *
 * Where the answer would be smaller than {@link AVATAR_MIN_SIZE} — a card-sized
 * plot, or a circle far larger than the chart is tall — it is 0 instead, and the
 * faces live only in the strip below. That is a real answer and not a failure:
 * shrink a face past that floor and it stops reading as a face. The floor itself
 * is a size the component draws happily; the rails use exactly it.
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
 * `cy` is bounded the same way, through {@link StackRise.bounds}, and that is
 * not optional decoration. The ladder alternates, which spreads a cluster in
 * both directions but does not keep it anywhere: three members who last logged
 * on the same day at nearly the same value, near either edge, walk the third
 * face clean out of the plot and over the day rail or the strip. Bounding the
 * rungs is what stops it; the ladder's span never could.
 *
 * Input order is restored on the way out; the chart never reorders members, not
 * even the ones it is only drawing.
 *
 * Two invariants, and what the tests check: every face lies wholly inside the
 * plot box, and no two faces are within `size` of each other in both axes at
 * once. Where the box is too small to have both, containment wins.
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
 *
 * **Every number in the prose is RAW and in its owner's own unit, on both
 * axes.** Nothing here is ever a share of anybody's day, in figures or in words:
 * a fraction is how tall a line is drawn and has no spoken form at all. That is
 * the same refusal the visible chart makes, and it has to hold here or the text
 * alternative becomes the one surface that hands a reader the scoreboard.
 *
 * **The description names whatever the chart is actually measured against, and
 * nothing else.** In value mode that is the group's shared goal and the band's
 * ordinary range, both of which are drawn. In fraction mode neither is: the band
 * is deliberately not shaded (see {@link PlotAxis.bandDrawable}), and there is no
 * single shared amount to name because everybody is measured against their own —
 * so each member's own goal is spoken beside their own numbers instead. Two
 * modalities describing different charts is worse than either alone.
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
	 * How many series the chart was GIVEN, hidden included — NOT the size of the
	 * comparison, which also counts watchers who appear in no series at all.
	 * Passing the roster count here re-breaks the empty case: it would call a
	 * comparison of one participant and four watchers "five hidden".
	 *
	 * Omitted means nobody is hidden, so it defaults to the visible count.
	 */
	memberCount?: number;
	/**
	 * The group's ordinary range. Omit it where the band's numbers are not in the
	 * units the chart is drawing — {@link PlotAxis.bandDrawable} is that
	 * question, and `fraction` suppresses the sentence a second way regardless.
	 */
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
