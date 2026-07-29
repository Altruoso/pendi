import { describe, expect, it } from 'vitest';
import { planConflictId, type PlanConflict } from '@pendi/types';
import { conflictMarkLabel, isImported, markDoubleBooked, sourceLabel } from './provenance.js';

const clash = (uids: string[], over: Partial<PlanConflict> = {}): PlanConflict => ({
	id: planConflictId(over.kind ?? 'double_booked', uids),
	kind: 'double_booked',
	blockUids: [...uids].sort(),
	overlapStartMin: 600,
	overlapEndMin: 630,
	...over
});

describe('sourceLabel', () => {
	it('says nothing for a block Pendi planned itself', () => {
		expect(sourceLabel(undefined)).toBeNull();
	});

	it('names the one calendar a block came from', () => {
		const l = sourceLabel({ sources: [{ id: 's1', name: 'Work' }] });
		expect(l?.text).toBe('Work');
		expect(l?.multi).toBe(false);
		expect(l?.title).toContain('Work');
	});

	it('names both when one meeting arrived from two calendars', () => {
		// The visible payoff of reconciling cross-source events: the person sees
		// that this single block is the standup from BOTH feeds.
		const l = sourceLabel({
			sources: [
				{ id: 's1', name: 'Work' },
				{ id: 's2', name: 'Personal' }
			]
		});
		expect(l?.text).toBe('Work · Personal');
		expect(l?.multi).toBe(true);
		expect(l?.title).toBe('The same event on Work and Personal — kept as one.');
	});

	it('does not render "Work · Work" when two calendars share a label', () => {
		// Two accounts, one name. The names de-duplicate; `multi` still reports the
		// truth, because it counts sources and not names.
		const l = sourceLabel({
			sources: [
				{ id: 's1', name: 'Work' },
				{ id: 's2', name: 'work' }
			]
		});
		expect(l?.text).toBe('Work');
		expect(l?.multi).toBe(true);
	});

	it('treats a blank name as nothing to say', () => {
		expect(sourceLabel({ sources: [{ id: 's1', name: '   ' }] })).toBeNull();
	});
});

describe('markDoubleBooked', () => {
	const blocks = [
		{ uid: 'a', title: 'Design review' },
		{ uid: 'b', title: '1:1 with Priya' },
		{ uid: 'c', title: 'Standup' }
	];

	it('renders nothing when the conflict pass never ran, and nothing when it found none', () => {
		expect(markDoubleBooked(blocks, undefined).size).toBe(0);
		expect(markDoubleBooked(blocks, []).size).toBe(0);
	});

	it('marks both sides of a pair and names the other one', () => {
		const marks = markDoubleBooked(blocks, [clash(['a', 'b'])]);
		expect([...marks.keys()].sort()).toEqual(['a', 'b']);
		expect(marks.get('a')?.otherTitles).toEqual(['1:1 with Priya']);
		expect(marks.get('b')?.otherTitles).toEqual(['Design review']);
		expect(marks.get('a')?.count).toBe(1);
	});

	it('ignores a suspected duplicate — that is a question about the feed, not the day', () => {
		const dup = clash(['a', 'b'], { kind: 'suspected_duplicate' });
		expect(markDoubleBooked(blocks, [dup]).size).toBe(0);
	});

	it('gives a block in several clashes one mark, pointing at the earliest', () => {
		const late = clash(['a', 'c'], { overlapStartMin: 900, overlapEndMin: 930 });
		const early = clash(['a', 'b'], { overlapStartMin: 600, overlapEndMin: 630 });
		// Emitted late-first on purpose: the mark must not depend on placer order.
		const marks = markDoubleBooked(blocks, [late, early]);
		expect(marks.get('a')?.id).toBe(early.id);
		expect(marks.get('a')?.count).toBe(2);
	});

	it('never keys on an empty uid', () => {
		// PlanBlock.uid defaults to "", so an unguarded key would collapse every
		// unsaved block onto one entry and flag blocks in no clash at all.
		const withBlank = [...blocks, { uid: '', title: 'Unsaved' }];
		const marks = markDoubleBooked(withBlank, [clash(['', 'a'])]);
		expect(marks.has('')).toBe(false);
		expect(marks.get('a')?.otherTitles).toEqual([]);
	});

	it('skips a clash naming a block this day does not draw', () => {
		const marks = markDoubleBooked(blocks, [clash(['a', 'gone'])]);
		expect([...marks.keys()]).toEqual(['a']);
		expect(marks.get('a')?.otherTitles).toEqual([]);
	});
});

describe('conflictMarkLabel', () => {
	it('reads as information, never as a failure', () => {
		const label = conflictMarkLabel({ id: 'x', count: 1, otherTitles: ['1:1 with Priya'] }, true);
		expect(label).toBe(
			'Also booked: 1:1 with Priya. Both are yours to keep or move. Tap to sort it out.'
		);
		expect(label).not.toMatch(/error|fail|conflict!|warning/i);
	});

	it('drops the call to action when there is nothing to tap', () => {
		expect(conflictMarkLabel({ id: 'x', count: 1, otherTitles: ['Standup'] }, false)).not.toContain(
			'Tap'
		);
	});

	it('counts the rest when a block is caught in more than one', () => {
		expect(
			conflictMarkLabel({ id: 'x', count: 3, otherTitles: ['Standup', 'Review'] }, false)
		).toBe('Also booked: Standup and Review. 3 overlaps here.');
	});
});

describe('isImported — the guard that makes the copy true', () => {
	// The resolution sheet tells the user "the change belongs in Work", and the
	// block's detail row says an imported event has to be changed in its source
	// calendar. Those sentences are only honest if the timeline actually refuses
	// to drag or resize it, and this predicate is that refusal.
	it('recognises a block by its provenance', () => {
		expect(isImported({ uid: 'anything', origin: { sources: [{ id: 's', name: 'Work' }] } })).toBe(
			true
		);
	});

	it('still recognises one by uid if provenance failed to populate', () => {
		// Two signals on purpose: a rule that must not fail open cannot rest on a
		// single field some future path forgets to fill.
		expect(isImported({ uid: 'extcal-9f2a' })).toBe(true);
	});

	it("leaves Pendi's own blocks alone", () => {
		expect(isImported({ uid: 'goal-run' })).toBe(false);
		expect(isImported({ uid: 'commit-work-0' })).toBe(false);
		expect(isImported({})).toBe(false);
	});

	it('does not mistake a block that merely mentions the prefix mid-uid', () => {
		expect(isImported({ uid: 'goal-extcal-reading' })).toBe(false);
	});
});
