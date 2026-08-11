import { describe, expect, it } from 'vitest';
import { Tracker, UpdateTrackerRequest, memberCriterion, sameUnit } from '@pendi/types';
import { applyTrackerPatch } from './tracker-patch.js';

/**
 * The optimistic cache has to mean by a patch exactly what the server means, or
 * the row on screen and the row in the database disagree until something
 * refetches.
 *
 * The CLEARS are the whole of the difference. The wire spells three things for
 * each of the two nullable fields — absent leaves the stored value, `null`
 * removes it, a value replaces it — and a plain `{ ...t, ...patch }` spread
 * collapses the middle one into a `null` sitting in a field that {@link Tracker}
 * says is a number (or a string) or nothing at all. That null does not merely
 * look untidy:
 *
 * - a cleared `target` keeps blocking the comparison default it should have
 *   released, because every reader asks whether a goal is SET and a null is not
 *   absent;
 * - a cleared `unit` is worse, because {@link sameUnit} reaches for `u.trim()`
 *   the moment a unit is not `undefined` — a stored null THROWS on the way to
 *   drawing a chart rather than mislabelling one.
 *
 * The assertions below are written so that spread would fail them: the schema is
 * parsed rather than eyeballed, and the consequential ones ask the real
 * consumers ({@link memberCriterion}, {@link sameUnit}) what a cleared row
 * resolves to.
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

/**
 * The second clearable field, and the one this function's own comment used to
 * call impossible: "`target` is the one that isn't [just a spread]". It stopped
 * being the only one the moment the tracker editor learned to send a `unit:
 * null` — the supply side and this consumer side are one change for that reason.
 *
 * A literal null landing in a cached `Tracker` is invisible to `tsc` here: the
 * old implementation spread the patch behind an `as Tracker` cast, so the type
 * system had nothing to say about it and `updateMeta` applied the result to both
 * the cache and the list snapshot.
 */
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
		// The type's own answer, not a hand-written one: `unit` is
		// `z.string().max(24).optional()`, so a stored null is a row the schema
		// rejects — which is what a spread would have produced.
		expect(Tracker.safeParse(applyTrackerPatch(BASE, { unit: null })).success).toBe(true);
	});

	it('replaces the unit with a word', () => {
		expect(applyTrackerPatch(BASE, { unit: 'litres' }).unit).toBe('litres');
	});

	/**
	 * The consequence the deletion exists for, and it is not cosmetic: `sameUnit`
	 * and `memberCriterion` treat "not undefined" as "names a unit" and call
	 * `.trim()` on it. A leftover `null` therefore does not mislabel a chart, it
	 * raises a TypeError on the way to drawing one — from a cached row, in the
	 * browser of the person who just emptied the box.
	 */
	it('clears a unit all the way through to what a comparison resolves', () => {
		const cleared = applyTrackerPatch(BASE, { unit: null, target: null });
		// Vacuously compatible, so the shared default applies again — which is
		// exactly what emptying the box asked for.
		expect(sameUnit(cleared.unit, 'litres')).toBe(true);
		expect(memberCriterion(cleared, { unit: 'litres', target: 3 })).toEqual({
			unit: 'litres',
			goal: 3
		});
		// And the null a spread would have left behind is not merely wrong, it is
		// unreadable — the failure mode this test is the fix for.
		expect(() => sameUnit({ ...BASE, unit: null as unknown as string }.unit, 'litres')).toThrow();
	});

	it('takes the wire shape the editor actually sends', () => {
		// Parsed by the request schema rather than hand-written, so this is the
		// contract `trackerUpdatePayload` (in @pendi/widgets) writes on the other
		// side of the call — the two packages cannot import each other's tests, but
		// they can be held to the same DTO.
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
 * The third clearable field, and the one where the clear is a person changing
 * their mind about the whole tracker rather than about a box in it.
 *
 * A `derived` tracker's days are not stored — they are computed from this spec
 * on every read — so the spec IS the series, and what a leftover value costs
 * here is the entire history a chart draws. The readers are forgiving in the
 * moment (they all ask `!t.signal`, and a null is falsy), which is precisely why
 * this needs a test: nothing misbehaves until something re-parses the row, and
 * then {@link Tracker} rejects a null where it wants an optional object. The
 * server erases the key outright (`signal = NONE`), so a cache that stored the
 * null would be describing a row that exists nowhere.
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
		// The type's own answer, not a hand-written one: `signal` is
		// `TrackerSignalSpec.optional()`, so a stored null is a row the schema
		// rejects — which is what a spread would have produced, and it would have
		// gone unnoticed for exactly as long as nothing re-parsed the cache.
		const next = applyTrackerPatch(DERIVED, { signal: null });
		expect(Tracker.safeParse(next).success).toBe(true);
		expect(Tracker.safeParse({ ...DERIVED, signal: null }).success).toBe(false);
	});

	it('replaces the spec WHOLE, leaving no part of the old one behind', () => {
		// The cache has to mean what the server's SET means. A spec re-pointed
		// from a reusable group to inline sources must not keep the `groupId`:
		// that is the merge bug `setSignal` exists to avoid, and a cache that
		// merged instead of replacing would show the wrong answer until a refetch.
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
		// Parsed by the request schema rather than hand-written, so this is the
		// contract `trackerUpdatePayload` (in @pendi/widgets) writes on the other
		// side of the call: the whole gesture — self-logged now, no spec, no unit
		// that described the ambient numbers.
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
 * The third answer, which is neither a value nor a clear.
 *
 * A patch built by spreading optional fields carries keys spelled `undefined`,
 * and `JSON.stringify` drops them before the request leaves the browser. The
 * server therefore never hears them and the stored value survives. A spread
 * wrote them into the cached row anyway, so the row on screen and the row in the
 * database disagreed until something refetched.
 *
 * The tracker editor used to reach the server this way for `signal` and no
 * longer does — it sends an explicit `null`, which is a REMOVAL. Keeping the two
 * spellings apart is this function's whole job: they are the two answers that
 * look alike in TypeScript and mean opposite things on the wire, and any other
 * caller (an `undefined` from a `Partial<Tracker>`, a hand-built patch) can
 * still spell either.
 */
describe('applyTrackerPatch — a key spelled `undefined`', () => {
	it('is "I didn’t touch this", exactly as the wire reads it', () => {
		const next = applyTrackerPatch(DERIVED, { name: 'Hydration', signal: undefined });
		expect(next.name).toBe('Hydration');
		expect(next.signal).toEqual(DERIVED.signal);
	});

	it('is the opposite of a null, on the one field that can now say both', () => {
		// The distinction stated as an inequality, because the two used to be the
		// same value arriving by two routes.
		expect(applyTrackerPatch(DERIVED, { signal: undefined }).signal).toEqual(DERIVED.signal);
		expect(applyTrackerPatch(DERIVED, { signal: null }).signal).toBeUndefined();
	});

	it('agrees with what `JSON.stringify` leaves of the same patch', () => {
		// The real arbiter: the cache should mean by a patch what the server will
		// be told, and the server is told whatever survives serialisation.
		const patch = { name: 'Hydration', signal: undefined, unit: undefined };
		const asSent = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
		expect(applyTrackerPatch(DERIVED, patch)).toEqual(applyTrackerPatch(DERIVED, asSent));
	});
});
