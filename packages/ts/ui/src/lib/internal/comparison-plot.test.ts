import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveRgba, stylesheetCascade } from '@pendi/engine';
import {
	CONCRETE_APPEARANCE_THEMES,
	GOAL_HEADROOM_SCALE,
	fractionBand,
	isDarkAppearanceTheme
} from '@pendi/types';
import {
	AVATAR_GAP,
	AVATAR_MAX_SIZE,
	AVATAR_MIN_SIZE,
	COMPARISON_PALETTE,
	PLOT_MIN_HEIGHT,
	avatarDiameter,
	dayTicks,
	describeChart,
	enumerateDays,
	fitChrome,
	fitsFaces,
	initials,
	paletteColor,
	placeAvatars,
	resolveAxis,
	rowOffset,
	routeOutliers,
	stackLabels,
	toSegments,
	toTrack
} from './comparison-plot.js';
import { COMPARISON_PALETTE as SHARED_PALETTE } from './comparison-palette.js';

describe('enumerateDays', () => {
	it('is inclusive at both ends', () => {
		expect(enumerateDays('2026-03-01', '2026-03-04')).toEqual([
			'2026-03-01',
			'2026-03-02',
			'2026-03-03',
			'2026-03-04'
		]);
	});

	it('gives a single-day window exactly one day', () => {
		expect(enumerateDays('2026-03-01', '2026-03-01')).toEqual(['2026-03-01']);
	});

	it('crosses a month and a leap-year February without a gap or a repeat', () => {
		const days = enumerateDays('2028-02-27', '2028-03-02');
		expect(days).toEqual(['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02']);
	});

	it('emits each calendar day exactly once across a spring-forward DST boundary', () => {
		// The reason this uses @internationalized/date and not `+86400000`: a
		// millisecond walk over a 23-hour day drifts backwards and starts
		// repeating a date, which shifts every point after it by one column.
		const days = enumerateDays('2026-03-06', '2026-03-12');
		expect(days).toHaveLength(7);
		expect(new Set(days).size).toBe(7);
		expect(days[0]).toBe('2026-03-06');
		expect(days[6]).toBe('2026-03-12');
	});

	it('answers empty for an inverted window rather than looping', () => {
		expect(enumerateDays('2026-03-04', '2026-03-01')).toEqual([]);
	});

	it('answers empty for an unparseable end rather than throwing in a template', () => {
		expect(enumerateDays('2026-03-01', 'not-a-day')).toEqual([]);
		expect(enumerateDays('', '2026-03-01')).toEqual([]);
	});
});

describe('resolveAxis · which of the two axes, and how tall', () => {
	/** A member who actually draws a line: days, and whatever goal they hold. */
	const logging = (goal: number | undefined) => ({ goal, counts: { '2026-03-01': 5 } });
	/** A member whose bound tracker was deleted: in the comparison, on no plot. */
	const deleted = { counts: {} };
	const withGoals = [logging(12), logging(3), logging(30)];

	it('leaves value mode exactly as it always was', () => {
		expect(
			resolveAxis({ band: { axisMax: 13, axis: 'value' }, series: withGoals, target: 8 })
		).toEqual({ fraction: false, axisMax: 13, target: 8, bandDrawable: true, goalLine: false });
	});

	it('reads an absent axis stamp as value, the way the wire default does', () => {
		// A payload written before fraction mode existed means what it always meant.
		expect(resolveAxis({ band: { axisMax: 13 }, series: withGoals }).fraction).toBe(false);
		expect(resolveAxis({ band: { axisMax: 13 }, series: withGoals }).bandDrawable).toBe(true);
	});

	it('keeps the value-mode floors: never below the shared target, never below 1', () => {
		expect(
			resolveAxis({ band: { axisMax: 5, axis: 'value' }, series: [], target: 12 }).axisMax
		).toBe(12);
		expect(resolveAxis({ band: { axisMax: 0, axis: 'value' }, series: [] }).axisMax).toBe(1);
	});

	it('enters fraction mode when the band says so and everybody has a goal', () => {
		const axis = resolveAxis({ band: { axisMax: 1.25, axis: 'fraction' }, series: withGoals });
		expect(axis.fraction).toBe(true);
		expect(axis.axisMax).toBe(1.25);
	});

	it('floors a fraction axis at GOAL_HEADROOM_SCALE, not at 1', () => {
		// An axis fitted to a group who all logged a third of their day would put
		// the 1.0 goal line off the top of the chart. The floor is what stops that,
		// and it is NOT the value-mode floor of 1 — at 1.0 of 1.0 the goal line
		// would be welded to the ceiling with no room for the ordinary overshoot.
		const axis = resolveAxis({ band: { axisMax: 0.4, axis: 'fraction' }, series: withGoals });
		expect(axis.axisMax).toBe(GOAL_HEADROOM_SCALE);
		expect(axis.axisMax).toBeGreaterThan(1);
	});

	it('IGNORES a raw target in fraction mode — the axis-inflation bug', () => {
		// The single most likely composition failure in the feature. `target` is a
		// raw amount; a fraction axis is in multiples of each person's own day.
		// Let 12 glasses through the Math.max and the axis becomes ten times too
		// tall, every finished day is drawn at 8% of the height, and the chart is
		// unreadable while looking entirely well-formed.
		const axis = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: withGoals,
			target: 12
		});
		expect(axis.axisMax).toBe(1.25);
		// And no line may be drawn from it either: null, not "the caller remembers".
		expect(axis.target).toBeNull();
	});

	it('passes a fraction axisMax through untouched above the floor, so the goal line DESCENDS', () => {
		// Composed against the real statistic rather than a typed number: this is
		// the table on GOAL_HEADROOM_SCALE, end to end. The line sits at
		// `1 / axisMax`, and 80% is the FLOOR CASE and not the rule.
		const lineAt = (ordinaryDay: number) => {
			const band = fractionBand([ordinaryDay, ordinaryDay, ordinaryDay]);
			return Math.round(100 / resolveAxis({ band, series: withGoals }).axisMax);
		};
		expect(lineAt(1)).toBe(80);
		expect(lineAt(2)).toBe(45);
		expect(lineAt(3)).toBe(30);
		expect(lineAt(10)).toBe(9);
	});

	it('falls back to values when ONE member WITH DAYS has no goal, rather than exiling them', () => {
		// All-or-nothing. Somebody who has set no goal is not dropped from the
		// picture so the other two can have a tidier axis.
		const axis = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: [logging(12), logging(3), logging(undefined)]
		});
		expect(axis.fraction).toBe(false);
	});

	it('treats a goal of zero, a negative and a NaN as no goal at all', () => {
		// Zero is the real case: an abstinence goal is a genuine thing to have set
		// and cannot be a denominator. The other two are broken payloads that must
		// not become a division.
		for (const goal of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(
				resolveAxis({
					band: { axisMax: 1.25, axis: 'fraction' },
					series: [logging(12), logging(goal)]
				}).fraction
			).toBe(false);
		}
	});

	it('does NOT let a member with no days hold the whole group on the raw axis', () => {
		// A member whose bound tracker was deleted draws nothing. Vetoing on them
		// would mean one deletion pins a group to raw values forever — and there is
		// nothing to gain, because a member with no line cannot be mis-positioned
		// by a goal they may not have. Veto here and the chart paints this fraction
		// band's normalised numbers as though they were amounts.
		const axis = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: [logging(12), logging(3), deleted]
		});
		expect(axis.fraction).toBe(true);
		expect(axis.goalLine).toBe(true);
	});

	it('falls back to values when NOBODY is drawable, rather than on a vacuous vote', () => {
		// The normalisation fraction mode describes could not have happened over an
		// empty set, and the stamp's one visible consequence would be a 1.0
		// "finished day" line with no finished day under it. `every` alone answers
		// true here, which is why the gate asks for a non-empty drawn set explicitly
		// rather than letting the answer fall out.
		const axis = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: [deleted, deleted]
		});
		expect(axis.fraction).toBe(false);
		expect(axis.goalLine).toBe(false);
	});

	it('reads value on a fraction band where everybody holds a goal but nobody has logged', () => {
		// The `length > 0` check is a LIVE path, not a defensive one, because the
		// server counts a different set: its gate asks whether a member's bound
		// TRACKER is there, and this one asks whether they have DAYS. Everybody's
		// tracker live and carrying a goal with nothing logged inside this window
		// satisfies the server's gate and not this one, so an ordinary payload
		// arrives stamped `fraction` with nothing to draw.
		//
		// Both answers are right about their own question and the divergence is
		// harmless, which is the part worth pinning: with no line on the plot the
		// two axes are indistinguishable, and `bandDrawable` stays false so none of
		// the band's normalised numbers can be painted as raw amounts.
		const idleWithGoal = (goal: number) => ({ goal, counts: {} });
		const axis = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: [idleWithGoal(12), idleWithGoal(8)]
		});
		expect(axis.fraction).toBe(false);
		expect(axis.goalLine).toBe(false);
		expect(axis.bandDrawable).toBe(false);
	});

	it('still enters fraction mode when only SOME members have logged', () => {
		// The other side of the same line, and the common case of it: one person
		// logging while a goal-carrying teammate has a quiet week must not drop the
		// whole chart off the fraction axis.
		const axis = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: [logging(12), { goal: 8, counts: {} }]
		});
		expect(axis.fraction).toBe(true);
		expect(axis.goalLine).toBe(true);
	});

	it('falls back to values on an empty chart', () => {
		const axis = resolveAxis({ band: { axisMax: 1.25, axis: 'fraction' }, series: [] });
		expect(axis.fraction).toBe(false);
		expect(axis.goalLine).toBe(false);
	});

	it('can only ever VETO the band’s stamp, never promote a value band', () => {
		// The asymmetry the whole gate rests on. Disagreeing with the server is
		// safe in exactly one direction: refusing a fraction band draws raw numbers
		// on a raw axis, while inventing fraction mode would divide by goals the
		// band never normalised against. No input may produce the second.
		for (const series of [
			[],
			[deleted],
			[logging(12)],
			[logging(12), logging(undefined)],
			[logging(12), deleted]
		]) {
			expect(resolveAxis({ band: { axisMax: 13, axis: 'value' }, series }).fraction).toBe(false);
			expect(resolveAxis({ band: { axisMax: 13 }, series }).fraction).toBe(false);
		}
	});

	it('never labels a goal line where no member holds a goal', () => {
		// Implied by the gate today — fraction mode already requires a drawable
		// member with a usable goal — and asserted separately because the two are
		// different questions. Loosen the gate and this is the failure that would
		// otherwise ship silently: a line labelled "goal" referring to nothing.
		for (const series of [[], [deleted], [logging(undefined)], [deleted, deleted]]) {
			const axis = resolveAxis({ band: { axisMax: 1.25, axis: 'fraction' }, series });
			expect(axis.goalLine).toBe(false);
		}
	});

	it('never divides by an absent goal, however the mode was decided', () => {
		// The hazard behind all of the above: a NaN reaching a path `d` or a style
		// string renders as nothing at all, silently, with no error to find it by.
		// A member with no goal is drawn raw rather than drawn wrong.
		const point = toSegments({ '2026-03-01': 8 }, ['2026-03-01'], 12, undefined)[0][0];
		expect(Number.isNaN(point.y)).toBe(false);
		expect(point.y).toBe(8);
	});

	it('never enters fraction mode on a value band, however many goals there are', () => {
		// The band's stamp chooses the axis; the series can only veto it. Its four
		// numbers are in the sample's own units and nothing else may reinterpret them.
		expect(resolveAxis({ band: { axisMax: 13, axis: 'value' }, series: withGoals }).fraction).toBe(
			false
		);
	});

	it('refuses to draw a fraction band’s numbers in BOTH of its cases', () => {
		// Drawn in fraction mode, the shading says "how far through their own day
		// most people get" — a follow-through distribution, and a characterisation
		// of whoever sits below it. Where the gate refused, the numbers are in a
		// space the chart is no longer drawing in and painting them as amounts is
		// simply false. Same answer, two different reasons.
		const drawn = resolveAxis({ band: { axisMax: 1.25, axis: 'fraction' }, series: withGoals });
		expect(drawn.fraction).toBe(true);
		expect(drawn.bandDrawable).toBe(false);

		const refused = resolveAxis({
			band: { axisMax: 1.25, axis: 'fraction' },
			series: [logging(undefined)]
		});
		expect(refused.fraction).toBe(false);
		expect(refused.bandDrawable).toBe(false);
	});

	it('rescues a non-finite axisMax or target with the floor instead of an infinite axis', () => {
		expect(resolveAxis({ band: { axisMax: Number.NaN, axis: 'value' }, series: [] }).axisMax).toBe(
			1
		);
		expect(
			resolveAxis({ band: { axisMax: Number.NaN, axis: 'fraction' }, series: withGoals }).axisMax
		).toBe(GOAL_HEADROOM_SCALE);
		expect(
			resolveAxis({ band: { axisMax: 5, axis: 'value' }, series: [], target: Number.NaN }).axisMax
		).toBe(5);
	});
});

describe('toSegments', () => {
	const days = enumerateDays('2026-03-01', '2026-03-05');

	it('breaks the line at un-logged days instead of drawing a zero', () => {
		// The whole contract: an absent day is "I did not record this", not
		// "I did none of this". Two runs, no point at the gap.
		const segments = toSegments({ '2026-03-01': 4, '2026-03-02': 6, '2026-03-05': 5 }, days, 10);
		expect(segments).toHaveLength(2);
		expect(segments[0].map((p) => p.day)).toEqual(['2026-03-01', '2026-03-02']);
		expect(segments[1].map((p) => p.day)).toEqual(['2026-03-05']);
		expect(segments.flat().some((p) => p.value === 0)).toBe(false);
	});

	it('treats a stored zero exactly as absence, the way the API does', () => {
		const withZero = toSegments({ '2026-03-01': 4, '2026-03-02': 0, '2026-03-03': 5 }, days, 10);
		const withGap = toSegments({ '2026-03-01': 4, '2026-03-03': 5 }, days, 10);
		expect(withZero).toEqual(withGap);
	});

	it('carries the x index of the day within the window, not of the run', () => {
		const segments = toSegments({ '2026-03-04': 3, '2026-03-05': 3 }, days, 10);
		expect(segments[0].map((p) => p.x)).toEqual([3, 4]);
	});

	it('clamps to the axis while keeping the real number', () => {
		const [run] = toSegments({ '2026-03-01': 4, '2026-03-02': 40 }, days, 10);
		expect(run[1]).toMatchObject({ y: 10, value: 40, clamped: true });
		expect(run[0]).toMatchObject({ y: 4, value: 4, clamped: false });
	});

	it('does not call a value sitting exactly on the axis clamped', () => {
		const [run] = toSegments({ '2026-03-01': 10 }, days, 10);
		expect(run[0]).toMatchObject({ y: 10, value: 10, clamped: false });
	});

	it('drops non-finite and negative junk rather than plotting it', () => {
		const segments = toSegments(
			{ '2026-03-01': Number.NaN, '2026-03-02': -3, '2026-03-03': 5 } as Record<string, number>,
			days,
			10
		);
		expect(segments).toHaveLength(1);
		expect(segments[0].map((p) => p.day)).toEqual(['2026-03-03']);
	});

	it('has nothing to draw for a member who logged nothing', () => {
		expect(toSegments({}, days, 10)).toEqual([]);
	});
});

describe('toTrack · the fix for a chart made of loose dots', () => {
	const march = enumerateDays('2026-03-01', '2026-03-30');

	it('joins Mon/Wed/Fri into one followable line instead of three dots', () => {
		// The shipped bug: `toSegments` alone gives three one-point runs, and a
		// one-point run has no path to draw, so somebody who logs every other day
		// rendered as unconnected dots. Most real logging looks like this.
		const track = toTrack(
			{ '2026-03-02': 6, '2026-03-04': 7, '2026-03-06': 5 },
			march.slice(0, 10),
			12
		);
		expect(track.runs.filter((r) => r.length > 1)).toEqual([]);
		expect(track.points.map((p) => p.day)).toEqual(['2026-03-02', '2026-03-04', '2026-03-06']);
		expect(track.bridges).toHaveLength(2);
		expect(track.bridges.map((b) => [b.from.day, b.to.day])).toEqual([
			['2026-03-02', '2026-03-04'],
			['2026-03-04', '2026-03-06']
		]);
	});

	it('bridges without inventing a value for the days nobody logged', () => {
		// The other half of the contract: connect the dots, never draw down to
		// zero and back. Nothing in the output sits on an un-logged day.
		const track = toTrack({ '2026-03-01': 4, '2026-03-05': 9 }, march, 12);
		const plotted = new Set(track.points.map((p) => p.day));
		expect(plotted).toEqual(new Set(['2026-03-01', '2026-03-05']));
		expect(track.points.some((p) => p.value === 0)).toBe(false);
		expect(track.bridges[0].from.value).toBe(4);
		expect(track.bridges[0].to.value).toBe(9);
	});

	it('counts the skipped days on each bridge, and never calls it zero', () => {
		const track = toTrack(
			{ '2026-03-01': 3, '2026-03-03': 3, '2026-03-10': 3, '2026-03-11': 3 },
			march,
			12
		);
		expect(track.bridges.map((b) => b.gapDays)).toEqual([1, 6]);
		expect(track.bridges.every((b) => b.gapDays >= 1)).toBe(true);
	});

	it('is one unbroken run and no bridges when somebody logs every day', () => {
		const counts = Object.fromEntries(march.map((day, i) => [day, 5 + (i % 3)]));
		const track = toTrack(counts, march, 12);
		expect(track.runs).toHaveLength(1);
		expect(track.runs[0]).toHaveLength(march.length);
		expect(track.bridges).toEqual([]);
		expect(track.points).toHaveLength(march.length);
	});

	it('is two dots and one long bridge when somebody logs twice in a month', () => {
		const track = toTrack({ '2026-03-02': 8, '2026-03-27': 6 }, march, 12);
		expect(track.runs.every((r) => r.length === 1)).toBe(true);
		expect(track.bridges).toHaveLength(1);
		expect(track.bridges[0].gapDays).toBe(24);
		expect(track.points).toHaveLength(2);
	});

	it('gives every logged day a point, in order, and nothing else', () => {
		const counts = { '2026-03-01': 4, '2026-03-02': 5, '2026-03-09': 6, '2026-03-20': 7 };
		const track = toTrack(counts, march, 12);
		expect(track.points).toEqual(track.runs.flat());
		expect(track.points.map((p) => p.x)).toEqual(
			[...track.points.map((p) => p.x)].sort((a, b) => a - b)
		);
		expect(track.points).toHaveLength(Object.keys(counts).length);
	});

	it('ends on the most recent logged day — where the face goes', () => {
		const track = toTrack({ '2026-03-01': 4, '2026-03-09': 6 }, march, 12);
		expect(track.last?.day).toBe('2026-03-09');
		expect(track.last?.value).toBe(6);
	});

	it('has no last point, and so no face, for a member who logged nothing', () => {
		const track = toTrack({}, march, 12);
		expect(track).toEqual({ points: [], runs: [], bridges: [], last: null });
	});

	it('keeps the clamp, so a bridge to an off-axis day still lands on the ceiling', () => {
		const track = toTrack({ '2026-03-01': 4, '2026-03-06': 40 }, march, 12);
		expect(track.bridges[0].to).toMatchObject({ y: 12, value: 40, clamped: true });
		expect(track.last?.y).toBe(12);
	});
});

describe('the fraction axis · everybody drawn against their OWN goal', () => {
	const days = ['2026-03-01', '2026-03-02', '2026-03-03'];

	it('positions a day at value/goal while the value stays the real number', () => {
		const [run] = toSegments({ '2026-03-01': 8 }, days, 1.25, 12);
		expect(run[0].y).toBeCloseTo(8 / 12, 12);
		// The number every label, tooltip and description prints. Raw, always.
		expect(run[0].value).toBe(8);
	});

	it('draws eight of twelve cups at exactly the height three of eight litres is', () => {
		// THE PROPERTY THE WHOLE AXIS EXISTS FOR. Neither was converted into the
		// other, and there is no unit anywhere in the arithmetic — only each
		// person's own denominator.
		//
		// The axis is deliberately roomy here. Equality alone is not enough of an
		// assertion: stop dividing by the goal and both raw numbers sail past a
		// tight ceiling, both clamp to it, and two heights that are wrong in the
		// same way still match. So the height itself is pinned.
		const cups = toSegments({ '2026-03-01': 8 }, days, 12, 12)[0][0];
		const litres = toSegments({ '2026-03-01': 3 }, days, 12, 4.5)[0][0];
		expect(cups.y).toBeCloseTo(2 / 3, 12);
		expect(litres.y).toBeCloseTo(2 / 3, 12);
		expect(cups.clamped).toBe(false);
		expect(litres.clamped).toBe(false);
		// …while the numbers a person reads stay stubbornly different.
		expect(cups.value).toBe(8);
		expect(litres.value).toBe(3);
	});

	it('puts a finished day on 1.0 whatever it was counted in, and does not clamp it', () => {
		for (const [value, goal] of [
			[12, 12],
			[3, 3],
			[30, 30],
			[0.5, 0.5]
		]) {
			const point = toSegments({ '2026-03-01': value }, days, GOAL_HEADROOM_SCALE, goal)[0][0];
			expect(point.y).toBeCloseTo(1, 12);
			expect(point.clamped).toBe(false);
		}
	});

	it('judges the clamp in FRACTION space, not against the raw number', () => {
		// 14 cups is a long way past an axisMax of 1.25 as a raw number and nowhere
		// near it as a share of a twelve-cup day. Clamping on the raw value would
		// weld every line to the ceiling the moment the axis stopped being in cups.
		const inside = toSegments({ '2026-03-01': 14 }, days, 1.25, 12)[0][0];
		expect(inside.clamped).toBe(false);
		expect(inside.y).toBeCloseTo(14 / 12, 12);

		// …and 20 of 12 genuinely is past it, so it clamps — with the real 20 kept.
		const outside = toSegments({ '2026-03-01': 20 }, days, 1.25, 12)[0][0];
		expect(outside.clamped).toBe(true);
		expect(outside.y).toBe(1.25);
		expect(outside.value).toBe(20);
	});

	it('pays NOTHING out for reaching the goal — the point is the same shape either side', () => {
		// The rule in its strongest form: crossing 1.0 changes no colour, adds no
		// marker and sets no state. A renderer can only reward a completion it can
		// SEE, so there must be no field here that tells it one happened. If this
		// test ever fails, something downstream has just been handed a badge to
		// award — on a surface other people read, which makes it a per-person
		// verdict with an audience and makes the smallest goal the winning move.
		const shapeAt = (value: number) => {
			const point = toSegments({ '2026-03-01': value }, days, 2, 12)[0][0];
			return { keys: Object.keys(point).sort(), clamped: point.clamped };
		};
		const short = shapeAt(6);
		const exact = shapeAt(12);
		const over = shapeAt(18);
		expect(exact).toEqual(short);
		expect(over).toEqual(short);
		expect(exact.keys).toEqual(['clamped', 'day', 'value', 'x', 'y']);
	});

	it('draws raw numbers when the goal is absent, zero, negative or non-finite', () => {
		// Value mode, and the defensive cases that must never become a division.
		for (const goal of [undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
			const point = toSegments({ '2026-03-01': 8 }, days, 20, goal)[0][0];
			expect(point.y).toBe(8);
			expect(point.value).toBe(8);
		}
	});

	it('carries the goal through every piece of a track — runs, bridges and the face', () => {
		const track = toTrack({ '2026-03-01': 6, '2026-03-03': 12 }, days, GOAL_HEADROOM_SCALE, 12);
		expect(track.points.map((p) => p.y)).toEqual([0.5, 1]);
		expect(track.points.map((p) => p.value)).toEqual([6, 12]);
		expect(track.bridges).toHaveLength(1);
		expect(track.bridges[0].from.y).toBe(0.5);
		expect(track.bridges[0].to.y).toBe(1);
		// Where the face goes — in fraction space, on their own last day.
		expect(track.last?.y).toBe(1);
		expect(track.last?.value).toBe(12);
	});

	it('still bridges rather than inventing a zero for an un-logged day', () => {
		// Absence is absence on either axis; normalising must not turn a gap into
		// a measured zero any more than raw drawing does.
		const track = toTrack({ '2026-03-01': 6, '2026-03-03': 6 }, days, 1.25, 12);
		expect(track.points).toHaveLength(2);
		expect(track.runs.every((run) => run.length === 1)).toBe(true);
		expect(track.bridges[0].gapDays).toBe(1);
	});
});

describe('routeOutliers · the one split the payload makes easy to get wrong', () => {
	const heavy = { userId: 'ade', typical: 20, aboveAxis: true };
	const ordinary = { userId: 'sam', typical: 12, aboveAxis: false };

	it('collapses a whole month of one member’s days into ONE off-scale entry', () => {
		// Thirty "beyond the chart" badges aimed at one person is the failure
		// this function exists to make impossible.
		const points = enumerateDays('2026-03-01', '2026-03-30').map((day) => ({
			userId: 'ade',
			day,
			value: 20
		}));
		const routed = routeOutliers([heavy, ordinary], points);
		expect(routed.dayMarkers).toEqual([]);
		expect(routed.offScale).toEqual([{ userId: 'ade', typical: 20 }]);
	});

	it('keeps a per-day marker for one unusual day from an on-axis member', () => {
		const routed = routeOutliers(
			[heavy, ordinary],
			[{ userId: 'sam', day: '2026-03-04', value: 31 }]
		);
		expect(routed.dayMarkers).toEqual([{ userId: 'sam', day: '2026-03-04', value: 31 }]);
		expect(routed.offScale).toEqual([{ userId: 'ade', typical: 20 }]);
	});

	it('routes each member independently in one mixed payload', () => {
		const routed = routeOutliers(
			[heavy, ordinary],
			[
				{ userId: 'ade', day: '2026-03-01', value: 22 },
				{ userId: 'sam', day: '2026-03-02', value: 30 },
				{ userId: 'ade', day: '2026-03-03', value: 19 }
			]
		);
		expect(routed.dayMarkers).toEqual([{ userId: 'sam', day: '2026-03-02', value: 30 }]);
		expect(routed.offScale).toEqual([{ userId: 'ade', typical: 20 }]);
	});

	it('drops a point belonging to nobody in the series rather than drawing it anonymously', () => {
		const routed = routeOutliers([ordinary], [{ userId: 'ghost', day: '2026-03-02', value: 99 }]);
		expect(routed.dayMarkers).toEqual([]);
		expect(routed.offScale).toEqual([]);
	});

	it('hides a toggled-off member’s rail and markers together', () => {
		// Toggling filters `series`, and both populations follow from it — there
		// is no path that leaves a hidden member's marker on the chart.
		const routed = routeOutliers(
			[ordinary],
			[
				{ userId: 'ade', day: '2026-03-01', value: 22 },
				{ userId: 'sam', day: '2026-03-02', value: 30 }
			]
		);
		expect(routed.offScale).toEqual([]);
		expect(routed.dayMarkers).toEqual([{ userId: 'sam', day: '2026-03-02', value: 30 }]);
	});

	it('lists off-scale members in series order, never by value', () => {
		const routed = routeOutliers([
			{ userId: 'b', typical: 40, aboveAxis: true },
			{ userId: 'a', typical: 90, aboveAxis: true }
		]);
		expect(routed.offScale.map((m) => m.userId)).toEqual(['b', 'a']);
	});

	it('is total on an absent outlier array', () => {
		expect(routeOutliers([ordinary])).toEqual({ dayMarkers: [], offScale: [] });
	});
});

describe('stackLabels', () => {
	const xOf = (n: number) => n;

	it('keeps everything on one row when nothing is close', () => {
		expect(stackLabels([0, 50, 100], xOf, 20).map((p) => p.row)).toEqual([0, 0, 0]);
	});

	it('lifts a colliding label to the next row', () => {
		const rows = stackLabels([0, 5], xOf, 20).map((p) => p.row);
		expect(rows).toEqual([0, 1]);
	});

	it('reuses row 0 once the gap reopens', () => {
		// 0 and 5 collide, 40 clears 0 again — three labels, two rows.
		const placed = stackLabels([0, 5, 40], xOf, 20);
		expect(placed.map((p) => ({ x: p.item, row: p.row }))).toEqual([
			{ x: 0, row: 0 },
			{ x: 5, row: 1 },
			{ x: 40, row: 0 }
		]);
	});

	it('never places two labels within minGap on the same row', () => {
		const xs = [0, 3, 6, 9, 12, 60, 63];
		const placed = stackLabels(xs, xOf, 10);
		const byRow = new Map<number, number[]>();
		for (const p of placed) byRow.set(p.row, [...(byRow.get(p.row) ?? []), p.item]);
		for (const row of byRow.values()) {
			const sorted = [...row].sort((a, b) => a - b);
			for (let i = 1; i < sorted.length; i++)
				expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(10);
		}
	});

	it('is deterministic for equal x, so a re-render never reshuffles rows', () => {
		const a = stackLabels(['p', 'q', 'r'], () => 7, 10);
		const b = stackLabels(['p', 'q', 'r'], () => 7, 10);
		expect(a).toEqual(b);
		expect(a.map((p) => p.item)).toEqual(['p', 'q', 'r']);
		expect(a.map((p) => p.row)).toEqual([0, 1, 2]);
	});

	it('has nothing to place for an empty list', () => {
		expect(stackLabels([], xOf, 10)).toEqual([]);
	});
});

describe('rowOffset', () => {
	it('leaves row 0 exactly on its anchor', () => {
		expect(rowOffset(0, 20)).toBe(0);
		expect(rowOffset(-1, 20)).toBe(0);
	});

	it('alternates above and below, one step further out each pair', () => {
		expect([1, 2, 3, 4, 5, 6].map((r) => rowOffset(r, 20))).toEqual([-20, 20, -40, 40, -60, 60]);
	});

	it('never puts two rows in the same place', () => {
		const seen = Array.from({ length: 12 }, (_, r) => rowOffset(r, 7));
		expect(new Set(seen).size).toBe(seen.length);
	});
});

describe('stackLabels · the two-axis form the faces use', () => {
	interface Face {
		id: string;
		x: number;
		y: number;
	}
	const rise = { yOf: (f: Face) => f.y, step: 20, minRise: 20 };
	// `p.y` and never `yOf(item) + rowOffset(row)`: the two-axis form answers
	// where the label LANDED, which is not always a whole number of rungs off the
	// anchor, and re-deriving it is how a bounded label escapes anyway.
	const place = (faces: Face[]) =>
		stackLabels(faces, (f) => f.x, 20, rise).map((p) => ({
			id: p.item.id,
			x: p.item.x,
			y: p.y ?? p.item.y
		}));

	const noOverlap = (placed: { x: number; y: number }[]) => {
		for (let i = 0; i < placed.length; i++)
			for (let j = i + 1; j < placed.length; j++)
				expect(
					Math.abs(placed[i].x - placed[j].x) >= 20 || Math.abs(placed[i].y - placed[j].y) >= 20
				).toBe(true);
	};

	it('leaves a face alone when only x is shared and the values are far apart', () => {
		// Two friends who both logged today but log very different amounts. There
		// is nothing to resolve, and lifting one would move it off its own line.
		const placed = place([
			{ id: 'a', x: 300, y: 20 },
			{ id: 'b', x: 300, y: 150 }
		]);
		expect(placed).toEqual([
			{ id: 'a', x: 300, y: 20 },
			{ id: 'b', x: 300, y: 150 }
		]);
	});

	it('leaves a face alone when only y is shared and the days are far apart', () => {
		const placed = place([
			{ id: 'a', x: 20, y: 90 },
			{ id: 'b', x: 300, y: 90 }
		]);
		expect(placed.map((p) => p.y)).toEqual([90, 90]);
	});

	it('separates two faces that crowd in both axes', () => {
		const placed = place([
			{ id: 'a', x: 300, y: 100 },
			{ id: 'b', x: 296, y: 106 }
		]);
		noOverlap(placed);
	});

	it('checks where labels LANDED, not where they started', () => {
		// Three faces 14px apart on one day. Row assignment by anchor clears each
		// against its neighbour and drops the third straight onto the lifted
		// second — which is the whole reason this form compares placed positions.
		const placed = place([
			{ id: 'a', x: 300, y: 100 },
			{ id: 'b', x: 300, y: 86 },
			{ id: 'c', x: 300, y: 72 }
		]);
		noOverlap(placed);
	});

	it('finds room for a whole circle landing on one day and one value', () => {
		const faces = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, x: 300, y: 100 }));
		const placed = place(faces);
		noOverlap(placed);
		expect(new Set(placed.map((p) => p.y)).size).toBe(9);
	});

	it('spreads BOTH ways, so a face at the top edge is not pushed off it', () => {
		// A one-directional ladder marches every crowded face up and out of the
		// plot; alternating uses the room below the anchor too.
		const placed = place([
			{ id: 'a', x: 300, y: 4 },
			{ id: 'b', x: 300, y: 8 },
			{ id: 'c', x: 300, y: 12 }
		]);
		expect(placed.some((p) => p.y > 12)).toBe(true);
		noOverlap(placed);
	});

	it('keeps every label inside bounds, alternating or not', () => {
		// Alternating decides the ORDER rungs are tried in, not where they land.
		// Unbounded, this exact fixture puts the third label at y = -28, entirely
		// off the top of the plot — which is what shipped, and what `bounds` is
		// for. The bounded run has to hold all three inside [0, 200].
		const faces = [
			{ id: 'a', x: 300, y: 4 },
			{ id: 'b', x: 300, y: 8 },
			{ id: 'c', x: 300, y: 12 }
		];
		const loose = stackLabels(faces, (f) => f.x, 20, rise).map((p) => p.y ?? 0);
		expect(Math.min(...loose)).toBeLessThan(0);

		const held = stackLabels(faces, (f) => f.x, 20, {
			...rise,
			bounds: { min: 0, max: 200 }
		}).map((p) => p.y ?? 0);
		for (const y of held) {
			expect(y).toBeGreaterThanOrEqual(0);
			expect(y).toBeLessThanOrEqual(200);
		}
		noOverlap(held.map((y, i) => ({ x: faces[i].x, y })));
	});

	it('prefers a crowded label to an escaped one when the box is too small', () => {
		// Four labels, one 20px lane. Containment is the invariant that must not
		// bend; separation is the one that gives.
		const faces = Array.from({ length: 4 }, (_, i) => ({ id: `m${i}`, x: 300, y: 10 }));
		const held = stackLabels(faces, (f) => f.x, 20, {
			...rise,
			bounds: { min: 0, max: 20 }
		});
		for (const p of held) {
			expect(p.y ?? 0).toBeGreaterThanOrEqual(0);
			expect(p.y ?? 0).toBeLessThanOrEqual(20);
		}
	});

	it('reports where a label LANDED, not where its row would put it', () => {
		// A row pulled back inside bounds no longer equals anchor + rowOffset, so
		// `y` is the value to draw at and re-deriving it reintroduces the escape.
		const [placed] = stackLabels([{ id: 'a', x: 0, y: -50 }], (f) => f.x, 20, {
			...rise,
			bounds: { min: 0, max: 100 }
		});
		expect(placed.y).toBe(0);
		expect(placed.row).toBe(0);
	});

	it('is deterministic, so a re-render never reshuffles the faces', () => {
		const faces = [
			{ id: 'a', x: 300, y: 100 },
			{ id: 'b', x: 300, y: 104 },
			{ id: 'c', x: 120, y: 60 }
		];
		expect(place(faces)).toEqual(place(faces));
	});

	it('still behaves exactly as the flat form when no rise is given', () => {
		const xs = [0, 5, 40];
		expect(stackLabels(xs, (n) => n, 20).map((p) => p.row)).toEqual([0, 1, 0]);
	});
});

describe('fitsFaces', () => {
	it('answers on the plot height alone, whoever is anchored in it', () => {
		// Deliberately independent of the member count: the off-scale rails carry
		// faces too, and gating them on the in-plot anchor count strips the faces
		// off the rails of a comparison where everybody is off-scale.
		expect(fitsFaces(37)).toBe(false);
		expect(fitsFaces(190)).toBe(true);
		expect(fitsFaces(Number.NaN)).toBe(false);
	});

	it('agrees with avatarDiameter about where the floor is', () => {
		for (const h of [0, 37, 71, 72, 100, 190]) {
			if (!fitsFaces(h)) expect(avatarDiameter(h, 2)).toBe(0);
		}
	});
});

describe('avatarDiameter', () => {
	it('draws no face at all in a card-sized plot', () => {
		// The h-16 card leaves about 37px of plot, which is under the floor a face
		// stops reading at — the strip below carries the faces instead.
		expect(avatarDiameter(37, 2)).toBe(0);
		expect(avatarDiameter(0, 2)).toBe(0);
	});

	it('caps at the largest size however much room there is', () => {
		expect(avatarDiameter(600, 2)).toBe(AVATAR_MAX_SIZE);
	});

	it('shrinks as more members share the plot, and stops rather than shrink too far', () => {
		const two = avatarDiameter(190, 2);
		const nine = avatarDiameter(190, 9);
		expect(two).toBeGreaterThanOrEqual(nine);
		expect(nine).toBeGreaterThanOrEqual(AVATAR_MIN_SIZE);
		// A circle far bigger than the chart is tall gets no in-plot faces at all.
		expect(avatarDiameter(190, 30)).toBe(0);
	});

	it('leaves room for the WORST case — everybody landing on the same spot', () => {
		// `count + 1` faces wide, not `count`. The legal window for a CENTRE is
		// `height - size` tall, and a ladder climbing from an arbitrary anchor
		// inside it loses up to two rungs to the two floors — so a span of exactly
		// `count - 1` rungs leaves an off-centre anchor one rung short, and the
		// last face has nowhere legal to stand.
		for (let height = 72; height <= 400; height++) {
			for (let count = 1; count <= 24; count++) {
				const size = avatarDiameter(height, count);
				if (size === 0) continue;
				expect(size).toBeGreaterThanOrEqual(AVATAR_MIN_SIZE);
				expect(size).toBeLessThanOrEqual(AVATAR_MAX_SIZE);
				expect((count + 1) * size + count * AVATAR_GAP).toBeLessThanOrEqual(height);
			}
		}
	});

	it('answers 0 for nonsense rather than a NaN diameter', () => {
		expect(avatarDiameter(Number.NaN, 3)).toBe(0);
		expect(avatarDiameter(200, 0)).toBe(0);
		expect(avatarDiameter(200, -2)).toBe(0);
		expect(avatarDiameter(200, 2.5)).toBe(0);
	});
});

describe('placeAvatars', () => {
	const size = 24;
	const width = 400;
	const height = 200;
	const box = { width, height, size };

	// Both helpers find the first violation and assert ONCE, rather than calling
	// `expect` per face. The sweeps below run ~12k layouts and ~70k faces, and an
	// expect() per face made the containment sweep take 15s on a CI runner — over
	// vitest's 5s default, while passing on a faster laptop. The cases checked are
	// identical either way; only the assertion count changes. The message carries
	// the offending numbers, so a failure is no harder to read than it was.
	const noOverlap = (faces: { cx: number; cy: number }[], s = size) => {
		let bad: string | null = null;
		for (let i = 0; i < faces.length && !bad; i++)
			for (let j = i + 1; j < faces.length && !bad; j++)
				if (!(Math.abs(faces[i].cx - faces[j].cx) >= s || Math.abs(faces[i].cy - faces[j].cy) >= s))
					bad = `faces ${i} (${faces[i].cx}, ${faces[i].cy}) and ${j} (${faces[j].cx}, ${faces[j].cy}) overlap at size ${s}`;
		expect(bad).toBeNull();
	};
	/** Every pixel of every face inside the plot. The invariant that must not bend. */
	const inside = (faces: { cx: number; cy: number }[], s = size, h = height) => {
		let bad: string | null = null;
		for (const f of faces) {
			if (
				!(f.cy - s / 2 >= 0) ||
				!(f.cy + s / 2 <= h) ||
				!(f.cx - s / 2 >= 0) ||
				!(f.cx + s / 2 <= width)
			) {
				bad = `face at (${f.cx}, ${f.cy}) size ${s} escapes the ${width}x${h} plot`;
				break;
			}
		}
		expect(bad).toBeNull();
	};

	// The sweep the three property tests below share. Anchors are clamped into
	// [0, h] because that is the only thing `yScale` can hand back, and negative
	// spreads matter as much as positive ones — the order members arrive in is
	// the server's, not sorted by value.
	const HEIGHTS = [72, 90, 100, 120, 155, 190, 197, 224, 260, 400];
	const COUNTS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
	const SPREADS = [0, 1, 2, 3, 5, 7, 11, 19, 40, -3, -9];
	const anchorsFor = (h: number) => [
		0,
		1,
		3,
		5,
		h / 4,
		h / 3,
		h / 2,
		(2 * h) / 3,
		h - 5,
		h - 3,
		h - 1,
		h
	];
	const cluster = (count: number, anchorY: number, spread: number, h: number) =>
		Array.from({ length: count }, (_, i) => ({
			userId: `m${i}`,
			x: 300,
			y: Math.min(Math.max(anchorY + i * spread, 0), h)
		}));

	it('sits a face on its own line end and says so', () => {
		const [face] = placeAvatars([{ userId: 'a', x: 120, y: 80 }], box);
		expect(face).toEqual({ userId: 'a', cx: 120, cy: 80, ax: 120, ay: 80, nudged: false });
	});

	it('keeps the rightmost face clear of the axis numbers in the gutter', () => {
		const [face] = placeAvatars([{ userId: 'a', x: width, y: 80 }], box);
		expect(face.cx).toBe(width - size / 2);
		// The point it belongs to is still the real one, so the plot can draw back to it.
		expect(face.ax).toBe(width);
	});

	it('pulls a face in off the left edge too', () => {
		const [face] = placeAvatars([{ userId: 'a', x: 0, y: 80 }], box);
		expect(face.cx).toBe(size / 2);
	});

	it('pulls a face down off the ceiling and up off the floor', () => {
		// A member whose last day sat exactly on the axis top, and one whose last
		// day was zero-ish: half a face would hang outside the plot either way.
		const faces = placeAvatars(
			[
				{ userId: 'top', x: 60, y: 0 },
				{ userId: 'bottom', x: 200, y: height }
			],
			box
		);
		inside(faces);
		expect(faces[0].cy).toBe(size / 2);
		expect(faces[1].cy).toBe(height - size / 2);
	});

	it('clamps BEFORE stacking, so being dragged in off the edge cannot cause an overlap', () => {
		// 26px apart at the anchor — wide enough to need no lift — but one of them
		// is off the edge and gets pulled 12px left, landing 14px from the other.
		const faces = placeAvatars(
			[
				{ userId: 'a', x: width, y: 80 },
				{ userId: 'b', x: width - 26, y: 84 }
			],
			box
		);
		noOverlap(faces);
		inside(faces);
	});

	it('never lets a crowded cluster at an edge walk out of the plot', () => {
		// The shipped bug. Three friends who each logged a little and last logged
		// on the same day put their anchors within a few pixels of the floor; the
		// unbounded ladder placed the second face ~34px BELOW the plot, over the
		// day rail and into the name strip. Same at the ceiling.
		for (const anchors of [
			[190, 193, 196],
			[4, 7, 10]
		]) {
			const faces = placeAvatars(
				anchors.map((y, i) => ({ userId: `m${i}`, x: 340, y })),
				{ width, height: 197, size: 26 }
			);
			inside(faces, 26, 197);
			noOverlap(faces, 26);
		}
	});

	it('separates a whole circle whose most recent days all land together', () => {
		// Size comes from `avatarDiameter`, so this is the real contract between
		// the two and not an invented pairing that happens to work.
		const s = avatarDiameter(190, 9);
		expect(s).toBeGreaterThan(0);
		const anchors = Array.from({ length: 9 }, (_, i) => ({ userId: `m${i}`, x: 380, y: 100 }));
		const faces = placeAvatars(anchors, { width, height: 190, size: s });
		noOverlap(faces, s);
		inside(faces, s, 190);
		expect(faces.filter((f) => f.nudged)).toHaveLength(8);
	});

	it('never puts a face outside the plot, for any layout a real chart produces', () => {
		// A sweep rather than a fixture, because the escape only showed up for
		// clusters of three or more near an edge — exactly the shape a hand-picked
		// case misses, and exactly the shape that shipped. Anchors are clamped to
		// [0, h] because that is what `yScale` can produce; sizes come from
		// `avatarDiameter`, so a regression in either function shows up here.
		//
		// This is the invariant that does not bend. A face outside the plot paints
		// over the day rail, the strip, or whatever the page put above the chart,
		// because both LayerCake layers are `overflow: visible`.
		let checked = 0;
		for (const h of HEIGHTS) {
			for (const count of COUNTS) {
				const s = avatarDiameter(h, count);
				if (s === 0) continue;
				for (const anchorY of anchorsFor(h)) {
					for (const spread of SPREADS) {
						const faces = placeAvatars(cluster(count, anchorY, spread, h), {
							width,
							height: h,
							size: s
						});
						inside(faces, s, h);
						checked += faces.length;
					}
				}
			}
		}
		// Guards the sweep itself: a typo in the generator that skipped every case
		// would otherwise pass in silence.
		expect(checked).toBeGreaterThan(10000);
	});

	it('separates every face whenever the crowd is a crowd rather than a full plot', () => {
		// The case the sizing is FOR: members whose most recent days land within a
		// face-height of each other. Every one of them gets its own clear space.
		for (const h of HEIGHTS) {
			for (const count of COUNTS) {
				const s = avatarDiameter(h, count);
				if (s === 0) continue;
				for (const anchorY of anchorsFor(h)) {
					for (const spread of SPREADS) {
						if (Math.abs(spread) * (count - 1) > s) continue;
						noOverlap(
							placeAvatars(cluster(count, anchorY, spread, h), { width, height: h, size: s }),
							s
						);
					}
				}
			}
		}
	});

	it('spreads rather than stacks when the plot is genuinely full', () => {
		// Members pinned at their own well-spaced anchors can leave a straggler
		// with nowhere fully clear — seven people who all logged today, two of
		// them at the very top of the axis. Containment still holds, and the
		// straggler takes the roomiest spot it can reach instead of landing on
		// somebody: no two faces ever share a pixel.
		for (const h of HEIGHTS) {
			for (const count of COUNTS) {
				const s = avatarDiameter(h, count);
				if (s === 0) continue;
				for (const anchorY of anchorsFor(h)) {
					for (const spread of SPREADS) {
						const faces = placeAvatars(cluster(count, anchorY, spread, h), {
							width,
							height: h,
							size: s
						});
						expect(new Set(faces.map((f) => f.cy)).size).toBe(faces.length);
					}
				}
			}
		}
	});

	it('flags a nudged face and keeps the point it came from', () => {
		const faces = placeAvatars(
			[
				{ userId: 'a', x: 200, y: 100 },
				{ userId: 'b', x: 200, y: 104 }
			],
			box
		);
		expect(faces[0].nudged).toBe(false);
		expect(faces[1].nudged).toBe(true);
		expect(faces[1]).toMatchObject({ ax: 200, ay: 104 });
	});

	it('calls a face nudged when containment moved it, not only when a row did', () => {
		// Row 0 pulled inside the box is still a face that is not on its own point,
		// so the leader line back to the day has to be drawn.
		const [face] = placeAvatars([{ userId: 'a', x: 200, y: 0 }], box);
		expect(face.nudged).toBe(true);
		expect(face.ay).toBe(0);
	});

	it('answers in the order it was given, never reordered by value', () => {
		const anchors = [
			{ userId: 'quiet', x: 300, y: 180 },
			{ userId: 'busy', x: 300, y: 10 }
		];
		expect(placeAvatars(anchors, box).map((f) => f.userId)).toEqual(['quiet', 'busy']);
	});

	it('draws nothing when the plot has no room for a face', () => {
		expect(placeAvatars([{ userId: 'a', x: 10, y: 10 }], { width, height, size: 0 })).toEqual([]);
	});
});

describe('fitChrome · the guard that keeps the plot off a negative height', () => {
	const card = 64; // h-16, the comparison card
	const full = 224; // h-56, the full view

	it('gives the full view everything it asks for', () => {
		const fit = fitChrome({ boxHeight: full, railBand: 40, markerBand: 26 });
		expect(fit).toEqual({ padTop: 76, padBottom: 17, bands: true });
		expect(full - fit.padTop - fit.padBottom).toBeGreaterThanOrEqual(PLOT_MIN_HEIGHT);
	});

	it('refuses two off-scale rails on a card instead of inverting the axis', () => {
		// The shipped failure: padTop 50 on a 64px box left the plot -3px tall,
		// and LayerCake hands `yScale` that range rather than clamping it.
		const fit = fitChrome({ boxHeight: card, railBand: 40, markerBand: 0 });
		expect(fit.bands).toBe(false);
		expect(card - fit.padTop - fit.padBottom).toBeGreaterThanOrEqual(0);
	});

	it('refuses one rail and two marker rows on a card, which also went negative', () => {
		const fit = fitChrome({ boxHeight: card, railBand: 20, markerBand: 26 });
		expect(fit.bands).toBe(false);
		expect(card - fit.padTop - fit.padBottom).toBeGreaterThanOrEqual(0);
	});

	it('still gives a card its bands when they genuinely fit', () => {
		expect(fitChrome({ boxHeight: card, railBand: 0, markerBand: 0 })).toMatchObject({
			padTop: 10,
			bands: true
		});
	});

	it('is all-or-nothing, never a partial band', () => {
		// Three rails drawn out of five would say two members are on the axis when
		// they are not, which is worse than drawing none.
		const fit = fitChrome({ boxHeight: 90, railBand: 100, markerBand: 0 });
		expect(fit.bands).toBe(false);
		expect(fit.padTop).toBeLessThanOrEqual(10);
	});

	it('asks for everything before the box has been measured', () => {
		// LayerCake draws nothing at zero height anyway, and the next frame corrects.
		expect(fitChrome({ boxHeight: 0, railBand: 40, markerBand: 13 })).toEqual({
			padTop: 63,
			padBottom: 17,
			bands: true
		});
	});

	it('never returns a negative plot height, for any box at all', () => {
		for (let boxHeight = 0; boxHeight <= 300; boxHeight++) {
			for (const railBand of [0, 20, 40, 100]) {
				for (const markerBand of [0, 13, 39]) {
					const fit = fitChrome({ boxHeight, railBand, markerBand });
					expect(fit.padTop).toBeGreaterThanOrEqual(0);
					expect(fit.padBottom).toBeGreaterThanOrEqual(0);
					if (boxHeight > 0) {
						expect(boxHeight - fit.padTop - fit.padBottom).toBeGreaterThanOrEqual(0);
					}
				}
			}
		}
	});
});

describe('initials · the fallback for a member with no photo', () => {
	it('takes up to two, uppercased', () => {
		expect(initials('Sam')).toBe('S');
		expect(initials('sam rivera')).toBe('SR');
		expect(initials('Ada B. Lovelace')).toBe('AB');
	});

	it('reads "You" the way the chart labels the viewer', () => {
		expect(initials('You')).toBe('Y');
	});

	it('answers a friendly face rather than an empty circle', () => {
		expect(initials('')).toBe('🙂');
		expect(initials('   ')).toBe('🙂');
		expect(initials(null)).toBe('🙂');
		expect(initials(undefined)).toBe('🙂');
	});

	it('takes whole characters, not half a surrogate pair', () => {
		expect(initials('🌸 Bo')).toBe('🌸B');
	});
});

describe('dayTicks', () => {
	it('always pins the first and last day', () => {
		const ticks = dayTicks(30);
		expect(ticks[0]).toBe(0);
		expect(ticks[ticks.length - 1]).toBe(29);
	});

	it('never repeats an index on a short window', () => {
		for (let n = 1; n <= 8; n++) {
			const ticks = dayTicks(n);
			expect(new Set(ticks).size).toBe(ticks.length);
			expect(ticks.every((t) => t >= 0 && t < n)).toBe(true);
		}
	});

	it('caps at maxTicks and stays ascending', () => {
		const ticks = dayTicks(90, 4);
		expect(ticks.length).toBeLessThanOrEqual(4);
		expect([...ticks].sort((a, b) => a - b)).toEqual(ticks);
	});

	it('answers empty for an empty window', () => {
		expect(dayTicks(0)).toEqual([]);
	});
});

describe('paletteColor', () => {
	it('re-exports the shared palette rather than declaring a second one', () => {
		// `@pendi/app-core` imports the same module to build its viewer-aware
		// colours, so the two packages can only agree while this stays a
		// re-export. A local array here would pass every other test in this file
		// and still make one person two different colours across two surfaces —
		// which is exactly how this feature was written before the merge.
		expect(COMPARISON_PALETTE).toBe(SHARED_PALETTE);
	});

	it('assigns by position, in fixed order', () => {
		expect(paletteColor(0)).toBe(COMPARISON_PALETTE[0]);
		expect(paletteColor(3)).toBe(COMPARISON_PALETTE[3]);
	});

	it('wraps past the end instead of handing back undefined', () => {
		expect(paletteColor(COMPARISON_PALETTE.length)).toBe(COMPARISON_PALETTE[0]);
		expect(paletteColor(-1)).toBe(COMPARISON_PALETTE[COMPARISON_PALETTE.length - 1]);
	});

	it('gives eight distinct colours before it repeats', () => {
		const first = Array.from({ length: COMPARISON_PALETTE.length }, (_, i) => paletteColor(i));
		expect(new Set(first).size).toBe(COMPARISON_PALETTE.length);
		expect(COMPARISON_PALETTE).toHaveLength(8);
	});

	it('contains NO accent-dependent token', () => {
		// --chart-1 is var(--primary), which follows data-accent. With it in the
		// palette a Sky-accent user gets a line identical to --kind-work's on the
		// light families — both are oklch(0.62 0.11 235) — so two friends
		// comparing a metric would be drawn in one colour. Sage/150,
		// Lavender/300 and Clementine/55 share a hue angle with other slots the
		// same way. The accent is a free user choice; the palette must not
		// depend on it.
		expect(COMPARISON_PALETTE).not.toContain('var(--chart-1)');
		expect(COMPARISON_PALETTE).not.toContain('var(--primary)');
		for (const color of COMPARISON_PALETTE) {
			// --chart-N is an alias layer whose first slot is the accent; the
			// palette names its tokens directly so no indirection can reintroduce it.
			expect(color).not.toMatch(/--chart-\d/);
			expect(color).toMatch(/^var\(--(kind-[a-z]+|leisure|mind)-mark\)$/);
		}
	});

	it('names only tokens the design system actually defines, in every theme', () => {
		// A typo (--kind-leisure for --leisure) resolves to nothing and paints an
		// invisible line, which no type or lint check would catch. Each token must
		// also resolve in EVERY theme, or the palette silently loses a member on
		// dusk/dark rather than on the theme it was written against.
		//
		// Resolved through the real cascade rather than grepped for `: oklch` in
		// the stylesheet text. The mark family is deliberately mostly IDENTITY —
		// `--kind-work-mark: var(--kind-work)` in `:root`, overridden with a
		// literal only where a theme's paper needs one — so a text search for a
		// literal per theme block reports a token that resolves perfectly well as
		// missing. Asking the cascade catches a dangling `var()` chain, which the
		// text search could not.
		//
		// It does NOT subsume the per-theme check, though, and the test below is
		// the other half: every theme resolves these, so a hue that lost its own
		// per-theme value would still resolve here — by silently inheriting
		// `:root`'s Dawn-tuned one.
		const css = readFileSync(
			resolve(dirname(fileURLToPath(import.meta.url)), '../app.css'),
			'utf8'
		);
		const cascade = stylesheetCascade(css);
		for (const theme of CONCRETE_APPEARANCE_THEMES) {
			const tokens = cascade({
				theme,
				accent: 'clementine',
				style: 'default',
				appFont: 'default',
				dark: isDarkAppearanceTheme(theme)
			});
			for (const color of COMPARISON_PALETTE) {
				expect(
					() => resolveRgba(color, (name) => tokens[name]),
					`${color} should resolve on ${theme}`
				).not.toThrow();
			}
		}
	});

	it('gives every palette hue its own value in every theme that restates them', () => {
		// The half the cascade check cannot see. A hue that lost its per-theme
		// literal still RESOLVES everywhere — it just quietly inherits `:root`'s
		// Dawn-tuned value, so Dusk would plot a series in a hue tuned for linen
		// paper and every test would stay green.
		//
		// Measured on the RAW hues rather than the `-mark` siblings, because the
		// marks are deliberately identity in most themes and have no per-theme
		// literal to count. The raw hues are what the marks resolve through, so
		// this guards the same property one level down: `--kind-work` is restated
		// in every theme block that restates the colour language, and every other
		// member of the palette must appear exactly as often.
		const css = readFileSync(
			resolve(dirname(fileURLToPath(import.meta.url)), '../app.css'),
			'utf8'
		);
		const blocks = css.match(/^\t--kind-work: oklch/gm)?.length ?? 0;
		expect(blocks).toBeGreaterThan(0);
		for (const color of COMPARISON_PALETTE) {
			const raw = color.slice('var('.length, -'-mark)'.length);
			const defined = css.match(new RegExp(`^\\t${raw}: oklch`, 'gm'))?.length ?? 0;
			expect(defined, `${raw} should be declared in all ${blocks} theme blocks`).toBe(blocks);
		}
	});
});

describe('describeChart · the text alternative', () => {
	const band = { low: 8, high: 14 };

	it('names every member with their real numbers', () => {
		const text = describeChart({
			members: [
				{ label: 'You', typical: 12, total: 340, aboveAxis: false },
				{ label: 'Sam', typical: 9, total: 260, aboveAxis: false }
			],
			band,
			unit: 'glasses',
			dayCount: 30
		});
		expect(text).toContain('You: typically 12 glasses a day, 340 glasses in total');
		expect(text).toContain('Sam: typically 9 glasses a day, 260 glasses in total');
		expect(text).toContain('between 8 and 14 glasses');
	});

	it('says an off-scale member logs more, and never that anyone is behind', () => {
		const text = describeChart({
			members: [
				{ label: 'Ade', typical: 20, total: 600, aboveAxis: true },
				{ label: 'Sam', typical: 9, total: 260, aboveAxis: false }
			],
			band,
			unit: 'glasses',
			dayCount: 30
		});
		expect(text).toContain('above the range this chart draws');
		for (const word of ['behind', 'ahead', 'winning', 'losing', 'best', 'worst', 'rank']) {
			expect(text.toLowerCase()).not.toContain(word);
		}
	});

	it('describes members in the given order, never sorted by value', () => {
		const text = describeChart({
			members: [
				{ label: 'Quiet', typical: 2, total: 40, aboveAxis: false },
				{ label: 'Busy', typical: 30, total: 900, aboveAxis: false }
			],
			band,
			dayCount: 30
		});
		expect(text.indexOf('Quiet')).toBeLessThan(text.indexOf('Busy'));
	});

	it('says "nothing logged yet" rather than a typical day of zero', () => {
		const text = describeChart({
			members: [{ label: 'Sam', typical: 0, total: 0, aboveAxis: false }],
			band: { low: 0, high: 0 },
			dayCount: 7
		});
		expect(text).toContain('Sam: nothing logged yet');
		expect(text).not.toContain('typically 0');
	});

	it('mentions a shared goal only when there is one', () => {
		const members = [{ label: 'You', typical: 6, total: 42, aboveAxis: false }];
		expect(describeChart({ members, band, dayCount: 7, target: 8 })).toContain(
			'The shared goal is 8 a day.'
		);
		expect(describeChart({ members, band, dayCount: 7 })).not.toContain('shared goal');
	});

	it('reads warmly when nobody has picked a tracker yet', () => {
		// Never "nobody has joined": a member can join a comparison to WATCH,
		// binding nothing and contributing no series, so an empty `members` says
		// nothing at all about who is in it.
		expect(describeChart({ members: [], band: { low: 0, high: 0 }, dayCount: 30 })).toBe(
			'Nobody has picked a tracker for this comparison yet.'
		);
	});

	it('does NOT claim nobody logged when the reader has merely hidden everyone', () => {
		// The live path into the empty branch is the all-hidden state: the
		// component renders its own empty-state div when `series` is empty, so it
		// only ever calls this with members: [] once somebody toggled them off.
		// A sighted reader sees "Everyone's tucked away"; the accessible name
		// must not tell a screen-reader user the opposite.
		const hiddenAll = describeChart({
			members: [],
			memberCount: 2,
			band: { low: 8, high: 14 },
			unit: 'glasses',
			dayCount: 30
		});
		expect(hiddenAll).toBe(
			'Every line in this chart is hidden right now — pick a name to show them again.'
		);
		expect(hiddenAll).not.toContain('logged');
		// And never a claim about the comparison's membership: a watcher is in it,
		// contributes no series, and was never hideable in the first place.
		expect(hiddenAll).not.toContain('Everyone in this comparison');
	});

	it('tells the two empty cases apart on memberCount alone', () => {
		const args = { members: [], band: { low: 0, high: 0 }, dayCount: 30 } as const;
		expect(describeChart({ ...args, memberCount: 0 })).not.toBe(
			describeChart({ ...args, memberCount: 1 })
		);
		// Omitted means nobody is hidden, so it must read as the no-members case.
		expect(describeChart(args)).toBe(describeChart({ ...args, memberCount: 0 }));
	});

	it('states each member’s numbers in THEIR unit, never the group’s', () => {
		// "3 litres" built from a shared label that meant cups is a lie told in the
		// product's own voice, and the description is the surface where it would be
		// told in full sentences.
		const text = describeChart({
			members: [
				{ label: 'You', typical: 10, total: 300, aboveAxis: false, unit: 'cups' },
				{ label: 'Sam', typical: 2.4, total: 72, aboveAxis: false, unit: 'litres' }
			],
			unit: 'cups',
			dayCount: 30
		});
		expect(text).toContain('You: typically 10 cups a day, 300 cups in total');
		expect(text).toContain('Sam: typically 2.4 litres a day, 72 litres in total');
		expect(text).not.toContain('2.4 cups');
	});

	it('falls back to the group’s unit only for a member who names none', () => {
		const text = describeChart({
			members: [{ label: 'Noa', typical: 5, total: 150, aboveAxis: false }],
			unit: 'glasses',
			dayCount: 30
		});
		expect(text).toContain('Noa: typically 5 glasses a day');
	});

	it('names each member’s own goal in fraction mode, as an AMOUNT', () => {
		// The one thing a reader of the text alternative cannot otherwise learn:
		// what each line is drawn against. Said as the amount it is, in the unit it
		// was set in — never as how much of it anybody has reached.
		const text = describeChart({
			members: [
				{ label: 'You', typical: 10, total: 300, aboveAxis: false, unit: 'cups', goal: 12 },
				{ label: 'Sam', typical: 2.4, total: 72, aboveAxis: false, unit: 'litres', goal: 3 }
			],
			dayCount: 30,
			fraction: true
		});
		expect(text).toContain('You: typically 10 cups a day, 300 cups in total, goal 12 cups a day');
		expect(text).toContain(
			'Sam: typically 2.4 litres a day, 72 litres in total, goal 3 litres a day'
		);
	});

	it('says nothing about the band or a shared goal in fraction mode', () => {
		// Neither is drawn there — the band because normalised shading characterises
		// whoever sits below it, the shared goal because everybody is measured
		// against their own. Describing a chart that is not on screen is worse than
		// describing less.
		const text = describeChart({
			members: [
				{ label: 'You', typical: 10, total: 300, aboveAxis: false, unit: 'cups', goal: 12 }
			],
			band: { low: 0.6, high: 1.08 },
			target: 12,
			dayCount: 30,
			fraction: true
		});
		expect(text).not.toContain('Most days across the group');
		expect(text).not.toContain('The shared goal');
		// And emphatically not the band's own normalised figures.
		expect(text).not.toContain('0.6');
		expect(text).not.toContain('1.08');
	});

	it('keeps a member’s goal out of it while they have logged nothing', () => {
		// Attaching a goal to an absence turns "I have not recorded this" into a
		// shortfall. Absence is absence.
		const text = describeChart({
			members: [{ label: 'Sam', typical: 0, total: 0, aboveAxis: false, unit: 'cups', goal: 12 }],
			dayCount: 30,
			fraction: true
		});
		expect(text).toContain('Sam: nothing logged yet');
		expect(text).not.toContain('goal 12');
	});

	it('does not announce per-member goals in value mode', () => {
		// There the chart draws ONE shared line and the description names it. A
		// second, per-person goal nobody's chart is measured against describes a
		// chart that is not there.
		const text = describeChart({
			members: [
				{ label: 'You', typical: 10, total: 300, aboveAxis: false, unit: 'cups', goal: 12 }
			],
			band: { low: 8, high: 14 },
			unit: 'cups',
			target: 12,
			dayCount: 30
		});
		expect(text).not.toContain('goal 12 cups a day,');
		expect(text).toContain('The shared goal is 12 cups a day.');
		expect(text).toContain('Most days across the group land between 8 and 14 cups.');
	});

	it('drops the band sentence when the band is not in the units being drawn', () => {
		const text = describeChart({
			members: [{ label: 'You', typical: 10, total: 300, aboveAxis: false }],
			dayCount: 30
		});
		expect(text).not.toContain('Most days across the group');
	});
});

describe('a share of somebody’s day is never printed — the load-bearing refusal', () => {
	it('never puts one in the text alternative, on either axis', () => {
		const members = [
			{ label: 'You', typical: 10, total: 300, aboveAxis: false, unit: 'cups', goal: 12 },
			{ label: 'Sam', typical: 20, total: 600, aboveAxis: true, unit: 'litres', goal: 3 }
		];
		for (const fraction of [true, false]) {
			const text = describeChart({
				members,
				band: { low: 8, high: 14 },
				unit: 'cups',
				target: 12,
				dayCount: 30,
				fraction
			});
			expect(text).not.toContain('%');
			expect(text.toLowerCase()).not.toContain('percent');
			// The RAW numbers, and not one of the fractions behind the geometry.
			expect(text).toContain('10 cups');
			expect(text).toContain('20 litres');
			expect(text).not.toContain('0.83');
			expect(text).not.toContain('6.67');
		}
	});

	it('has no arithmetic anywhere in the chart that could build one', () => {
		// A scan rather than a behaviour: multiplying a fraction out by a hundred
		// is the one mechanical way this gets reintroduced, and it would arrive in
		// a template where no unit test can see it. Mixed units are exactly what
		// makes ranking impossible, and a printed share is precisely what would put
		// "Sam's at 120%, you're at 40%" back on the screen.
		for (const path of [
			'src/lib/internal/comparison-plot.ts',
			'src/lib/components/comparison-chart.svelte'
		]) {
			expect(readFileSync(path, 'utf8'), path).not.toMatch(/[*×]\s*100\b/);
		}
	});
});
