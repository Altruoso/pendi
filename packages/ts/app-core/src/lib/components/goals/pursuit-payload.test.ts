import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { zod4 } from 'sveltekit-superforms/adapters';
// Parsed with the real request schemas rather than eyeballed: these builders
// exist to hand the client something the API will accept, and the requests are
// the only authority on that.
import { CreatePursuitRequest, UpdatePursuitRequest, type Pursuit } from '@pendi/types';
import { pursuitCreatePayload, pursuitFormSeed, pursuitUpdatePayload } from './pursuit-payload.js';

/** All three clearable fields SET, so "the box is empty" and "the row has
 *  nothing" are never the same starting point. */
const SAVED: Pursuit = {
	id: 'p1',
	title: 'Red Dead Redemption 2',
	kind: 'finish-game',
	nature: ['personal', 'leisure'],
	progress: { unit: 'hours', current: 10, total: 60, minPerUnit: 60 },
	targetDate: '2026-12-01',
	linkedGoalLabel: 'Guitar',
	appeal: 'love',
	status: 'active',
	log: [],
	createdAt: '2026-08-01T00:00:00.000Z'
};

/** The form as it stands after opening the editor on `SAVED` and touching
 *  nothing — the real starting point for every "emptied" case below. */
const untouched = (): CreatePursuitRequest => pursuitFormSeed(SAVED, null);

describe('the seeding, which is what makes an empty box mean anything', () => {
	/**
	 * `sveltekit-superforms` defaults every NULLABLE field to `null`, so a form
	 * built on the UPDATE request opens holding three clears and submits them for
	 * a pursuit nobody edited — which is why the editor validates the CREATE
	 * shape and assembles the patch afterwards.
	 *
	 * If the first three stop being `null` the clears went away; if the last
	 * three start being null, the form was swapped onto the update side and every
	 * untouched save now erases.
	 */
	it('is why the form is built on the create request, not the update one', () => {
		const trap = zod4(UpdatePursuitRequest).defaults;
		expect(trap.targetDate).toBeNull();
		expect(trap.linkedGoalLabel).toBeNull();
		expect(trap.appeal).toBeNull();

		const safe = zod4(CreatePursuitRequest).defaults;
		expect(safe.targetDate).toBeUndefined();
		expect(safe.linkedGoalLabel).toBeUndefined();
		expect(safe.appeal).toBeUndefined();
	});

	it('opens on the stored values, so nothing is empty for the wrong reason', () => {
		expect(untouched()).toMatchObject({
			targetDate: '2026-12-01',
			linkedGoalLabel: 'Guitar',
			appeal: 'love'
		});
	});

	/**
	 * Through the shape superforms actually starts a form on: `defaults(seed,
	 * adapter)` is the adapter's own defaults with the seed laid over them.
	 * Modelled rather than called, because the root entry pulls in a `.svelte`
	 * file this package's plugin-free vitest cannot load — the adapter half is
	 * real, and it is the half that would carry a null.
	 */
	it('submits no clear at all for a pursuit nobody edited', () => {
		const opened: CreatePursuitRequest = {
			...zod4(CreatePursuitRequest).defaults,
			...untouched()
		};
		const patch = pursuitUpdatePayload(opened);
		expect(patch.targetDate).toBe('2026-12-01');
		expect(patch.linkedGoalLabel).toBe('Guitar');
		expect(patch.appeal).toBe('love');
		expect(UpdatePursuitRequest.safeParse(patch).success).toBe(true);
	});
});

/**
 * The three fields, each read through its own lens so the assertions stay typed
 * rather than indexing the patch by a string.
 *
 * `empty` is what the CONTROL actually produces on a clear — `undefined` from
 * the DateField's clear button, from the practice picker's "None", and from
 * deselecting an appeal chip — which a merge would otherwise read as "I didn't
 * touch this".
 */
const CLEARABLE: {
	name: string;
	was: unknown;
	empty: (d: CreatePursuitRequest) => CreatePursuitRequest;
	replaced: (d: CreatePursuitRequest) => CreatePursuitRequest;
	next: unknown;
	read: (p: UpdatePursuitRequest) => unknown;
}[] = [
	{
		name: 'targetDate',
		was: '2026-12-01',
		empty: (d) => ({ ...d, targetDate: undefined }),
		replaced: (d) => ({ ...d, targetDate: '2027-03-14' }),
		next: '2027-03-14',
		read: (p) => p.targetDate
	},
	{
		name: 'linkedGoalLabel',
		was: 'Guitar',
		empty: (d) => ({ ...d, linkedGoalLabel: undefined }),
		replaced: (d) => ({ ...d, linkedGoalLabel: 'Running' }),
		next: 'Running',
		read: (p) => p.linkedGoalLabel
	},
	{
		name: 'appeal',
		was: 'love',
		empty: (d) => ({ ...d, appeal: undefined }),
		replaced: (d) => ({ ...d, appeal: 'dread' }),
		next: 'dread',
		read: (p) => p.appeal
	}
];

describe('pursuitUpdatePayload — the three fields the editor lets you empty', () => {
	it.each(CLEARABLE)('$name: untouched leaves it alone', (f) => {
		// Restating the stored value IS leaving it alone under a merge, and it is
		// all a seeded form has to hand.
		expect(f.read(pursuitUpdatePayload(untouched()))).toBe(f.was);
	});

	it.each(CLEARABLE)('$name: emptied REMOVES it, rather than saying nothing', (f) => {
		expect(f.read(pursuitUpdatePayload(f.empty(untouched())))).toBeNull();
	});

	it.each(CLEARABLE)('$name: a value replaces it', (f) => {
		expect(f.read(pursuitUpdatePayload(f.replaced(untouched())))).toBe(f.next);
	});

	it.each(CLEARABLE)('$name: the clear is a word the request type carries', (f) => {
		// `null` is only a removal if the DTO admits it; otherwise this is a patch
		// the API refuses wholesale.
		const parsed = UpdatePursuitRequest.parse(pursuitUpdatePayload(f.empty(untouched())));
		expect(f.read(parsed)).toBeNull();
	});

	it('clears all three at once when all three are emptied', () => {
		let data = untouched();
		for (const f of CLEARABLE) data = f.empty(data);
		const parsed = UpdatePursuitRequest.parse(pursuitUpdatePayload(data));
		expect(parsed.targetDate).toBeNull();
		expect(parsed.linkedGoalLabel).toBeNull();
		expect(parsed.appeal).toBeNull();
	});

	it('never writes the cover back — that link belongs to the cover endpoints', () => {
		// On an edit the wire `imageUrl` is a derived presigned url, so
		// round-tripping it poisons the stored provider art.
		expect(pursuitUpdatePayload(untouched()).imageUrl).toBeUndefined();
	});
});

/**
 * "No finish line, no target date, ever" is the dialog's own promise, and the
 * switch stops RENDERING the field — so a stored date that survives as
 * `undefined` is one nobody can see, on a pursuit the engine goes on pacing to a
 * day it officially no longer has.
 */
describe('switching a pursuit to eternal', () => {
	const eternal = (): CreatePursuitRequest => ({ ...untouched(), kind: 'eternal' });

	it('CLEARS the finish date rather than quietly keeping it', () => {
		expect(pursuitUpdatePayload(eternal()).targetDate).toBeNull();
		expect(UpdatePursuitRequest.parse(pursuitUpdatePayload(eternal())).targetDate).toBeNull();
	});

	it('drops the finish line left over from the kind switch', () => {
		expect(pursuitUpdatePayload(eternal()).progress?.total).toBeUndefined();
	});

	it('keeps the lifetime ledger it does have', () => {
		const patch = pursuitUpdatePayload(eternal());
		expect(patch.progress?.current).toBe(10);
		expect(patch.progress?.unit).toBe('hours');
	});
});

describe('pursuitCreatePayload — a new pursuit has nothing to remove', () => {
	const fresh = (): CreatePursuitRequest => pursuitFormSeed(null, null);

	it('leaves an untouched field ABSENT rather than clearing it', () => {
		const payload = pursuitCreatePayload({ ...fresh(), title: 'Perfect the piano' });
		expect(payload.targetDate).toBeUndefined();
		expect(payload.linkedGoalLabel).toBeUndefined();
		expect(payload.appeal).toBeUndefined();
		expect(CreatePursuitRequest.safeParse(payload).success).toBe(true);
		// The create request refuses a null anyway — the other half of the same
		// rule (see `clearable-fields.test.ts`).
		expect(
			CreatePursuitRequest.safeParse({ ...payload, targetDate: null }).success,
			'CreatePursuitRequest.targetDate must not be nullable'
		).toBe(false);
	});

	it('carries a value the person did fill in', () => {
		const payload = pursuitCreatePayload({
			...fresh(),
			title: 'Red Dead Redemption 2',
			targetDate: '2026-12-01',
			linkedGoalLabel: 'Guitar',
			appeal: 'dread'
		});
		expect(payload).toMatchObject({
			targetDate: '2026-12-01',
			linkedGoalLabel: 'Guitar',
			appeal: 'dread'
		});
		expect(CreatePursuitRequest.safeParse(payload).success).toBe(true);
	});

	it('gives an eternal practice no finish line and no date at all', () => {
		const payload = pursuitCreatePayload({
			...fresh(),
			title: 'Perfect the piano',
			kind: 'eternal',
			progress: { unit: 'hours', current: 0, total: 60, minPerUnit: 60 },
			targetDate: '2026-12-01'
		});
		expect(payload.targetDate).toBeUndefined();
		expect(payload.progress.total).toBeUndefined();
		// Absent, never `null`: a pursuit being made has nothing to take off.
		expect(CreatePursuitRequest.safeParse(payload).success).toBe(true);
	});
});

describe('pursuitFormSeed', () => {
	it('takes the pursuit over the prefill, and the prefill over nothing', () => {
		expect(pursuitFormSeed(SAVED, { title: 'Other', targetDate: '2030-01-01' })).toMatchObject({
			title: 'Red Dead Redemption 2',
			targetDate: '2026-12-01'
		});
		expect(pursuitFormSeed(null, { title: 'Other', targetDate: '2030-01-01' })).toMatchObject({
			title: 'Other',
			targetDate: '2030-01-01'
		});
	});

	it('gives a new pursuit its kind’s nature tags rather than an empty answer', () => {
		expect(pursuitFormSeed(null, { kind: 'finish-game' }).nature?.length).toBeGreaterThan(0);
	});

	it('never seeds the cover url', () => {
		// Same reason it is never sent: on an edit it is a derived presigned url.
		expect(
			pursuitFormSeed({ ...SAVED, imageUrl: 'https://example.test/art.png' }, null).imageUrl
		).toBeUndefined();
	});
});

/** Scanned rather than mounted (the `plate-section-unlink` idiom): this package
 *  has no component harness, the call lives in an `onUpdate` inside a `.svelte`
 *  file, and the way it regresses is somebody posting `f.data` again. */
describe('the editor posts the assembled payloads', () => {
	const src = () => readFileSync('src/lib/components/goals/pursuit-editor.svelte', 'utf8');

	it('sends the update patch through the builder that can say null', () => {
		expect(src()).toContain('api.updatePursuit(pursuit.id, pursuitUpdatePayload(f.data))');
	});

	it('sends the create request through its own builder', () => {
		expect(src()).toContain('api.createPursuit(pursuitCreatePayload(f.data))');
	});

	it('posts the raw form data to neither port', () => {
		// The bug in one line: `updatePursuit(id, f.data)` sends `undefined` for
		// every emptied field, and `undefined` is "unchanged".
		expect(src()).not.toMatch(/api\.updatePursuit\([^,]+,\s*(data|f\.data)\s*\)/);
		expect(src()).not.toMatch(/api\.createPursuit\(\s*(data|f\.data)\s*\)/);
	});
});
