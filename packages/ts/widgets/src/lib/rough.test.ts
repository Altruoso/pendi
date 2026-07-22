import { describe, it, expect } from 'vitest';
import type { PlanBlock } from '@pendi/types';
import { dayBounds, minOfISO, roughReader, spanOfBlock } from './rough.js';

const DATE = '2026-07-21';

function block(over: Partial<PlanBlock> & { uid: string; from: string; to: string }): PlanBlock {
	const { from, to, ...rest } = over;
	return {
		title: 'Block',
		kind: 'personal',
		...rest,
		start: `${DATE}T${from}:00Z`,
		end: `${DATE}T${to}:00Z`
	} as PlanBlock;
}

describe('spanOfBlock / minOfISO — wall clock, unfolded past midnight', () => {
	it('reads minutes of day', () => {
		expect(minOfISO(`${DATE}T07:30:00Z`)).toBe(450);
		expect(spanOfBlock(block({ uid: 'a', from: '09:00', to: '10:30' }))).toEqual({
			start: 540,
			end: 630
		});
	});

	it('never returns a negative span across midnight', () => {
		expect(spanOfBlock(block({ uid: 'a', from: '23:20', to: '00:40' }))).toEqual({
			start: 1400,
			end: 1480
		});
	});
});

describe('dayBounds', () => {
	it('is the extent of the day, and undefined with no day', () => {
		expect(
			dayBounds([
				block({ uid: 'a', from: '09:00', to: '10:00' }),
				block({ uid: 'b', from: '07:30', to: '08:00' })
			])
		).toEqual({ start: 450, end: 600 });
		expect(dayBounds([])).toBeUndefined();
	});
});

describe('roughReader — the register picks the vocabulary', () => {
	it('calls a break a window and leaves an obligation a slot', () => {
		const brk = block({ uid: 'lunch', from: '12:45', to: '13:30', kind: 'break' });
		const work = block({ uid: 'w', from: '09:00', to: '11:00', natures: ['obligation'] });
		const say = roughReader([brk, work]);
		expect(say.isRough(brk)).toBe(true);
		expect(say.isRough(work)).toBe(false);
	});

	it('says where and roughly how long, never a clock', () => {
		const brk = block({ uid: 'lunch', from: '12:45', to: '13:30', kind: 'break' });
		const say = roughReader([brk]);
		expect(say.where(brk)).toBe('midday');
		expect(say.label(brk)).toBe('midday · about 45m');
		expect(say.label(brk)).not.toMatch(/\d{1,2}:\d{2}/);
	});

	it('holds a person to neither end: the duration is the block, not the window', () => {
		// A 20-minute block gets a 2-hour window, and still says "about 20m".
		const brk = block({ uid: 'tea', from: '15:00', to: '15:20', kind: 'break' });
		expect(roughReader([brk]).label(brk)).toBe('afternoon · about 20m');
	});
});

describe('roughReader — clamped to the container, like the timeline', () => {
	// The regression the adversary caught: `windowFor` floors the low edge and
	// ceils the high one to a 30-minute grain, so widening is NOT symmetric and
	// can move the midpoint across a part-of-day boundary. Unbounded, this block
	// reads "early morning"; clamped to the container that starts with it, the
	// timeline reads "morning". Both surfaces must say the same thing.
	const parent = block({
		uid: 'work',
		from: '07:30',
		to: '17:00',
		natures: ['obligation']
	});
	const child = block({
		uid: 'coffee',
		from: '07:30',
		to: '07:50',
		kind: 'break',
		parentUid: 'work'
	});

	it('clamps a declared child to its container', () => {
		expect(roughReader([parent, child]).where(child)).toBe('morning');
	});

	it('clamps a child that only sits inside its container by time', () => {
		const undeclared = block({ uid: 'coffee', from: '07:30', to: '07:50', kind: 'break' });
		expect(roughReader([parent, undeclared]).where(undeclared)).toBe('morning');
	});

	it('still covers the block itself after clamping', () => {
		const say = roughReader([parent, child]);
		expect(say.label(child)).toBe('morning · about 20m');
	});

	it('falls back to the day frame for a block with no container', () => {
		const lone = block({ uid: 'tea', from: '15:00', to: '15:20', kind: 'break' });
		expect(roughReader([lone]).where(lone)).toBe('afternoon');
	});

	it('labels a block the reader has never seen rather than throwing', () => {
		const stranger = block({ uid: 'ghost', from: '20:00', to: '20:30', kind: 'break' });
		expect(roughReader([]).label(stranger)).toBe('evening · about 30m');
	});
});
