import { describe, expect, it } from 'vitest';
import { Tracker, memberCriterion } from '@pendi/types';
import { applyTrackerPatch } from './tracker-patch.js';

/**
 * The optimistic cache has to mean by a patch exactly what the server means, or
 * the row on screen and the row in the database disagree until something
 * refetches.
 *
 * `target` is the whole of the difference. The wire spells three things —
 * absent leaves the stored goal, `null` removes it, a number replaces it — and
 * a plain `{ ...t, ...patch }` spread collapses the middle one into a `null`
 * sitting in a field that {@link Tracker} says is a number or nothing. That
 * null does not merely look untidy: the readers downstream ask whether a goal
 * is SET, and a null is not absent, so a cleared goal keeps blocking the
 * comparison default it should have released.
 *
 * The assertions below are written so that spread would fail them: the schema
 * is parsed rather than eyeballed, and the last one asks the real consumer
 * ({@link memberCriterion}) what a cleared row resolves to.
 */
const BASE: Tracker = {
	id: 't1',
	name: 'Water',
	unit: 'cups',
	source: 'manual',
	target: 8,
	createdAt: '2026-08-01T00:00:00Z',
	data: { counts: {} }
};

describe('applyTrackerPatch', () => {
	it('leaves the stored goal alone when the patch does not mention it', () => {
		const next = applyTrackerPatch(BASE, { name: 'Hydration' });
		expect(next.name).toBe('Hydration');
		expect(next.target).toBe(8);
	});

	it('REMOVES the key on a null, rather than storing one', () => {
		const next = applyTrackerPatch(BASE, { target: null });
		expect('target' in next).toBe(false);
		expect(next.target).toBeUndefined();
	});

	it('leaves a row that still parses as a Tracker', () => {
		// The type's own answer, not a hand-written one: `target` is
		// `z.number().nonnegative().optional()`, so a stored null is a row the
		// schema rejects — which is what a spread would have produced.
		const next = applyTrackerPatch(BASE, { target: null });
		expect(Tracker.safeParse(next).success).toBe(true);
	});

	it('replaces the goal with a number, and stores 0 as a goal of zero', () => {
		expect(applyTrackerPatch(BASE, { target: 12 }).target).toBe(12);
		const zeroed = applyTrackerPatch(BASE, { target: 0 });
		expect(zeroed.target).toBe(0);
		// `0` is not the eraser: the key stays, because an abstinence goal is a
		// goal somebody set. See `Tracker.target`.
		expect('target' in zeroed).toBe(true);
	});

	it('clears a goal all the way through to what a comparison resolves', () => {
		// The consequence the deletion exists for. A member with no goal of their
		// own takes the comparison's shared default (memberCriterion rule 3); a
		// member whose `target` is a leftover `null` takes NEITHER — the rule-2
		// `!== undefined` gate fires on the null and hands back no goal at all.
		// So a spread does not merely store an odd value, it silently drops the
		// group's default for the person who just cleared their own.
		const cleared = applyTrackerPatch(BASE, { target: null });
		expect(memberCriterion(cleared, { unit: 'cups', target: 12 })).toEqual({
			unit: 'cups',
			goal: 12
		});
	});

	it('does not mutate the row it was given', () => {
		// The cache hands out the same object to every widget reading the
		// tracker; deleting a key in place would clear the goal on rows nobody
		// patched.
		const before = { ...BASE };
		applyTrackerPatch(BASE, { target: null });
		expect(BASE).toEqual(before);
	});
});
