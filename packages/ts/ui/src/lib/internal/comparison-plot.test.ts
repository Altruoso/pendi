import { describe, expect, it } from 'vitest';
import {
	COMPARISON_PALETTE,
	dayTicks,
	describeChart,
	enumerateDays,
	paletteColor,
	routeOutliers,
	stackLabels,
	toSegments
} from './comparison-plot.js';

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
	it('assigns by position, in fixed order', () => {
		expect(paletteColor(0)).toBe(COMPARISON_PALETTE[0]);
		expect(paletteColor(3)).toBe(COMPARISON_PALETTE[3]);
	});

	it('wraps past the end instead of handing back undefined', () => {
		expect(paletteColor(COMPARISON_PALETTE.length)).toBe(COMPARISON_PALETTE[0]);
		expect(paletteColor(-1)).toBe(COMPARISON_PALETTE[COMPARISON_PALETTE.length - 1]);
	});

	it('gives six distinct colours before it repeats', () => {
		const first = Array.from({ length: COMPARISON_PALETTE.length }, (_, i) => paletteColor(i));
		expect(new Set(first).size).toBe(COMPARISON_PALETTE.length);
	});

	it('skips --chart-4, whose hue collides with --chart-1', () => {
		expect(COMPARISON_PALETTE).not.toContain('var(--chart-4)');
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

	it('reads warmly when nobody is in it yet', () => {
		expect(describeChart({ members: [], band: { low: 0, high: 0 }, dayCount: 30 })).toBe(
			'No one has logged anything yet over these 30 days.'
		);
	});
});
