import { describe, expect, it } from 'vitest';
import {
	partOfDay,
	precisionForRegister,
	resolvePrecision,
	roughDuration,
	windowFor,
	windowLabel
} from './precision.js';

describe('resolvePrecision', () => {
	it('honours an explicit value over the register', () => {
		expect(resolvePrecision({ precision: 'slot', natures: ['leisure'] })).toBe('slot');
		expect(resolvePrecision({ precision: 'window', natures: ['obligation'], kind: 'work' })).toBe(
			'window'
		);
	});

	it('does NOT treat an absent precision as a slot', () => {
		// The whole point of the field being optional: unstated falls back to the
		// register, so a leisure block never inherits a precise time by default.
		expect(resolvePrecision({ natures: ['leisure'] })).toBe('window');
		expect(resolvePrecision({ kind: 'break' })).toBe('window');
		expect(resolvePrecision({ activityType: 'break' })).toBe('window');
	});

	it('keeps work-register time precise', () => {
		expect(resolvePrecision({ natures: ['obligation'], kind: 'work' })).toBe('slot');
		expect(resolvePrecision({ natures: ['personal'], kind: 'personal' })).toBe('slot');
		expect(resolvePrecision({})).toBe('slot');
	});

	it('reads leisure out of a combined register', () => {
		expect(precisionForRegister(['social', 'leisure'], 'connection')).toBe('window');
		expect(precisionForRegister(['social', 'obligation'], 'connection')).toBe('slot');
	});

	it('gives a break a home, not a timestamp, even when tagged as an obligation', () => {
		expect(resolvePrecision({ natures: ['obligation'], kind: 'break' })).toBe('window');
	});
});

describe('precisionForRegister · parity with the engine', () => {
	// These are the exact answers `precisionFor` (+ generateDayPlan's break
	// clause) gives in @pendi/engine. If this table and the engine's ever
	// disagree, the same block renders two different ways in two surfaces.
	it('returns UNSTATED where the engine returns undefined', () => {
		expect(precisionForRegister(undefined)).toBeUndefined();
		expect(precisionForRegister([])).toBeUndefined();
		expect(precisionForRegister(['personal'])).toBeUndefined();
		expect(precisionForRegister(['social'])).toBeUndefined();
		expect(precisionForRegister(['personal', 'social'])).toBeUndefined();
	});

	it('does not infer a window from a rest ACTIVITY', () => {
		// `PlanBlock.precision` is chosen from the register, never the activity.
		// `rest` is an activity; the engine says nothing about it, so neither do we.
		expect(precisionForRegister(undefined, 'rest')).toBeUndefined();
		expect(precisionForRegister(['personal'], 'rest')).toBeUndefined();
	});

	it('lets obligation beat leisure, as the budget does', () => {
		expect(precisionForRegister(['obligation', 'leisure'])).toBe('slot');
	});

	it('takes the break clause from either the kind or the activity type', () => {
		expect(precisionForRegister(undefined, 'break')).toBe('window');
		expect(precisionForRegister(['obligation'], undefined, 'break')).toBe('window');
	});
});

describe('windowFor', () => {
	it('widens a short block to a rough window on the grain', () => {
		// 30-minute coffee at 13:00 → a two-hour window, edges on the half hour.
		expect(windowFor({ start: 780, end: 810 })).toEqual({ start: 720, end: 870 });
	});

	it('always contains the block itself', () => {
		const w = windowFor({ start: 600, end: 690 });
		expect(w.start).toBeLessThanOrEqual(600);
		expect(w.end).toBeGreaterThanOrEqual(690);
	});

	it('stays roomier than a long block rather than hugging it', () => {
		const w = windowFor({ start: 600, end: 780 }); // 3h block
		expect(w.end - w.start).toBeGreaterThanOrEqual(180 + 60);
	});

	it('clamps to its container so widening cannot push a child out of its parent', () => {
		const w = windowFor({ start: 960, end: 990 }, { bounds: { start: 540, end: 1020 } });
		expect(w.start).toBeGreaterThanOrEqual(540);
		expect(w.end).toBeLessThanOrEqual(1020);
	});

	it('never reports a window narrower than the block, even inside tight bounds', () => {
		const w = windowFor({ start: 600, end: 700 }, { bounds: { start: 620, end: 660 } });
		expect(w.start).toBeLessThanOrEqual(600);
		expect(w.end).toBeGreaterThanOrEqual(700);
	});

	it('stays inside a day the caller declares', () => {
		const day = { start: 0, end: 1440 };
		expect(windowFor({ start: 0, end: 20 }, { bounds: day }).start).toBe(0);
		expect(windowFor({ start: 1420, end: 1440 }, { bounds: day }).end).toBe(1440);
	});

	it('never cuts a window short of a block that runs past midnight', () => {
		// The engine's currency for a late night is unfolded minutes (23:20 →
		// 01:00 is 1400 → 1500). A hardcoded 1440 ceiling used to hand back a
		// window that did not even cover the block.
		const w = windowFor({ start: 1400, end: 1500 });
		expect(w.start).toBeLessThanOrEqual(1400);
		expect(w.end).toBeGreaterThanOrEqual(1500);
	});

	it('survives an inverted span', () => {
		const w = windowFor({ start: 600, end: 540 });
		expect(w.start).toBeLessThanOrEqual(600);
		expect(w.end).toBeGreaterThanOrEqual(600);
	});
});

describe('partOfDay / roughDuration / windowLabel', () => {
	it('names the part of the day', () => {
		expect(partOfDay(2 * 60)).toBe('overnight');
		expect(partOfDay(7 * 60)).toBe('early morning');
		expect(partOfDay(10 * 60)).toBe('morning');
		expect(partOfDay(13 * 60)).toBe('midday');
		expect(partOfDay(15 * 60)).toBe('afternoon');
		expect(partOfDay(19 * 60)).toBe('evening');
		expect(partOfDay(22 * 60)).toBe('night');
	});

	it('wraps rather than falling off the clock', () => {
		expect(partOfDay(1440 + 10 * 60)).toBe('morning');
		expect(partOfDay(-60)).toBe('night');
	});

	it('says durations roughly', () => {
		expect(roughDuration(43)).toBe('45m');
		expect(roughDuration(60)).toBe('1h');
		expect(roughDuration(95)).toBe('1h 30m');
		expect(roughDuration(120)).toBe('2h');
		expect(roughDuration(1)).toBe('5m');
	});

	it('labels a window with a place and a length, never a clock time', () => {
		const nominal = { start: 780, end: 825 };
		const label = windowLabel(nominal, windowFor(nominal));
		expect(label).toBe('midday · about 45m');
		expect(label).not.toMatch(/\d{1,2}:\d{2}/);
	});
});
