import { describe, expect, it } from 'vitest';
import { Tracker, UpdateTrackerRequest, memberCriterion, sameUnit } from '@pendi/types';
import { applyTrackerPatch } from './tracker-patch.js';

/**
 * The optimistic cache has to mean by a patch exactly what the server means, or
 * the row on screen and the row in the database disagree until something
 * refetches. The CLEARS are the whole of the difference: the wire spells three
 * things for each nullable field — absent leaves the stored value, `null`
 * removes it, a value replaces it — and a plain `{ ...t, ...patch }` spread
 * collapses the middle one into a `null` sitting where {@link Tracker} promises
 * a number, a string, or nothing at all.
 *
 * Every assertion below is written so that a spread would fail it.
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
		// The type's own answer rather than a hand-written one: `target` is
		// `.optional()`, so a stored null is a row the schema rejects.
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
		// A member with no goal takes the comparison's shared default
		// (memberCriterion rule 3); a member whose `target` is a leftover `null`
		// takes NEITHER, because rule 2's `!== undefined` gate fires on the null.
		const cleared = applyTrackerPatch(BASE, { target: null });
		expect(memberCriterion(cleared, { unit: 'cups', target: 12 })).toEqual({
			unit: 'cups',
			goal: 12
		});
	});

	it('does not mutate the row it was given', () => {
		// The cache hands the same object to every widget reading the tracker, so
		// deleting a key in place clears the goal on rows nobody patched.
		const before = { ...BASE };
		applyTrackerPatch(BASE, { target: null });
		expect(BASE).toEqual(before);
	});
});

/** The second clearable field. A literal null landing in a cached `Tracker` is
 *  invisible to `tsc` — the merge writes through a `Record<string, unknown>`
 *  view of the row — so the unit needs the same tests the goal has. */
describe('applyTrackerPatch — the unit', () => {
	it('leaves the stored unit alone when the patch does not mention it', () => {
		expect(applyTrackerPatch(BASE, { target: 12 }).unit).toBe('cups');
	});

	it('REMOVES the key on a null, rather than storing one', () => {
		const next = applyTrackerPatch(BASE, { unit: null });
		expect('unit' in next).toBe(false);
		expect(next.unit).toBeUndefined();
	});

	it('leaves a row that still parses as a Tracker', () => {
		expect(Tracker.safeParse(applyTrackerPatch(BASE, { unit: null })).success).toBe(true);
	});

	it('replaces the unit with a word', () => {
		expect(applyTrackerPatch(BASE, { unit: 'litres' }).unit).toBe('litres');
	});

	/** `sameUnit` and `memberCriterion` treat "not undefined" as "names a unit"
	 *  and call `.trim()` on it, so a leftover `null` does not mislabel a chart —
	 *  it raises a TypeError on the way to drawing one. */
	it('clears a unit all the way through to what a comparison resolves', () => {
		const cleared = applyTrackerPatch(BASE, { unit: null, target: null });
		// Vacuously compatible, so the shared default applies again — which is
		// what emptying the box asked for.
		expect(sameUnit(cleared.unit, 'litres')).toBe(true);
		expect(memberCriterion(cleared, { unit: 'litres', target: 3 })).toEqual({
			unit: 'litres',
			goal: 3
		});
		// The null a spread would leave behind is not merely wrong, it is unreadable.
		expect(() => sameUnit({ ...BASE, unit: null as unknown as string }.unit, 'litres')).toThrow();
	});

	it('takes the wire shape the editor actually sends', () => {
		// Parsed by the request schema rather than hand-written: the two packages
		// cannot import each other's tests, but both can be held to the same DTO
		// that `trackerUpdatePayload` (in @pendi/widgets) writes against.
		const patch = UpdateTrackerRequest.parse({ name: 'Water', unit: null, target: null });
		const next = applyTrackerPatch(BASE, patch);
		expect(next.name).toBe('Water');
		expect('unit' in next).toBe(false);
		expect('target' in next).toBe(false);
		expect(Tracker.safeParse(next).success).toBe(true);
	});
});

const DERIVED: Tracker = {
	...BASE,
	name: 'Anime',
	unit: 'episodes',
	source: 'derived',
	signal: { system: 'plan', metric: 'personalMin', aggregate: 'sum' }
};

/**
 * The third clearable field, where the clear is a person changing their mind
 * about the whole tracker rather than about a box in it: a `derived` tracker's
 * days are computed from this spec on every read, so the spec IS the series.
 *
 * The readers are forgiving in the moment — they all ask `!t.signal` and a null
 * is falsy — which is why it needs a test: nothing misbehaves until something
 * re-parses the row. The server erases the key outright (`signal = NONE`), so a
 * cache holding the null describes a row that exists nowhere.
 */
describe('applyTrackerPatch — the ambient signal', () => {
	it('leaves the stored spec alone when the patch does not mention it', () => {
		const next = applyTrackerPatch(DERIVED, { name: 'Shows' });
		expect(next.name).toBe('Shows');
		expect(next.signal).toEqual(DERIVED.signal);
	});

	it('REMOVES the key on a null, rather than storing one', () => {
		const next = applyTrackerPatch(DERIVED, { signal: null });
		expect('signal' in next).toBe(false);
		expect(next.signal).toBeUndefined();
	});

	it('leaves a row that still parses as a Tracker', () => {
		const next = applyTrackerPatch(DERIVED, { signal: null });
		expect(Tracker.safeParse(next).success).toBe(true);
		expect(Tracker.safeParse({ ...DERIVED, signal: null }).success).toBe(false);
	});

	it('replaces the spec WHOLE, leaving no part of the old one behind', () => {
		// The cache has to mean what the server's SET means: a spec re-pointed
		// from a reusable group to inline sources must not keep the `groupId`,
		// which is the merge bug `setSignal` exists to avoid.
		const grouped: Tracker = {
			...DERIVED,
			signal: { system: 'media', metric: 'episodes', groupId: 'g1', aggregate: 'sum' }
		};
		const next = applyTrackerPatch(grouped, {
			signal: {
				system: 'media',
				metric: 'episodes',
				sources: [{ system: 'media', metric: 'episodes', ref: 'show1' }],
				aggregate: 'sum'
			}
		});
		expect(next.signal?.groupId).toBeUndefined();
		expect(next.signal?.sources).toHaveLength(1);
	});

	it('takes the wire shape the editor actually sends when a tracker stops deriving', () => {
		// The whole gesture as the editor sends it: self-logged now, no spec, and
		// no unit that described the ambient numbers.
		const patch = UpdateTrackerRequest.parse({
			source: 'manual',
			signal: null,
			unit: null
		});
		const next = applyTrackerPatch(DERIVED, patch);
		expect(next.source).toBe('manual');
		expect('signal' in next).toBe(false);
		expect('unit' in next).toBe(false);
		expect(Tracker.safeParse(next).success).toBe(true);
	});

	it('does not mutate the row it was given', () => {
		const before = { ...DERIVED };
		applyTrackerPatch(DERIVED, { signal: null });
		expect(DERIVED).toEqual(before);
	});
});

/**
 * The third answer, which is neither a value nor a clear. A patch built by
 * spreading optional fields carries keys spelled `undefined`, and
 * `JSON.stringify` drops them before the request leaves the browser — so the
 * SERVER never hears them and the stored value survives. `undefined` and `null`
 * look alike in TypeScript and mean opposite things on the wire; keeping them
 * apart is this function's whole job.
 */
describe('applyTrackerPatch — a key spelled `undefined`', () => {
	it('is "I didn’t touch this", exactly as the wire reads it', () => {
		const next = applyTrackerPatch(DERIVED, { name: 'Hydration', signal: undefined });
		expect(next.name).toBe('Hydration');
		expect(next.signal).toEqual(DERIVED.signal);
	});

	it('is the opposite of a null, on the one field that can now say both', () => {
		expect(applyTrackerPatch(DERIVED, { signal: undefined }).signal).toEqual(DERIVED.signal);
		expect(applyTrackerPatch(DERIVED, { signal: null }).signal).toBeUndefined();
	});

	it('agrees with what `JSON.stringify` leaves of the same patch', () => {
		// The real arbiter: the server is told whatever survives serialisation.
		const patch = { name: 'Hydration', signal: undefined, unit: undefined };
		const asSent = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
		expect(applyTrackerPatch(DERIVED, patch)).toEqual(applyTrackerPatch(DERIVED, asSent));
	});
});
