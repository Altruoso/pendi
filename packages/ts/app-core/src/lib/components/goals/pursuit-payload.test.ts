import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { zod4 } from 'sveltekit-superforms/adapters';
// Parsed with the real request schemas rather than eyeballed: the point of these
// builders is that what they hand the client is something the API will accept,
// and the requests are the only authority on that.
import { CreatePursuitRequest, UpdatePursuitRequest, type Pursuit } from '@pendi/types';
import { pursuitCreatePayload, pursuitFormSeed, pursuitUpdatePayload } from './pursuit-payload.js';

/**
 * A pursuit with all three clearable fields SET, so that "the box is empty" and
 * "the row has nothing" are never the same starting point.
 */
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
	 * The trap, stated as the fact it is. `sveltekit-superforms` defaults every
	 * NULLABLE field to `null`, so a form built on the UPDATE request would open
	 * holding three clears and submit them for a pursuit nobody edited.
	 *
	 * This is why the editor validates the CREATE shape and assembles the patch
	 * afterwards. If the first three expectations ever stop being `null` the
	 * clears went away; if the last three start being null, the form schema was
	 * swapped for the update side and every untouched save now erases.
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
	 * The whole seeding claim, end to end and through the shape superforms
	 * actually starts a form on: `defaults(seed, adapter)` is the adapter's own
	 * defaults with the seed laid over them. Modelled here rather than called,
	 * because `sveltekit-superforms`'s root entry pulls in a `.svelte` file that
	 * this package's plugin-free vitest cannot load; the adapter half is the real
	 * one, and it is the half that would carry a null.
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
 * `empty` is what the CONTROL actually produces when somebody clears it: the
 * DateField's clear button sets `undefined` by its own documented contract, the
 * practice picker maps its "None" option to `undefined`, and deselecting an
 * appeal chip does the same. Every one of those used to travel as an absent key,
 * which a merge reads as "I didn't touch this".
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
		// what a seeded form has to hand: the box is not empty, so there is nothing
		// to say beyond what is in it.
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
		// The wire `imageUrl` on an edit is a derived presigned url; round-tripping
		// it would poison the stored provider art.
		expect(pursuitUpdatePayload(untouched()).imageUrl).toBeUndefined();
	});
});

/**
 * THE regression the eternal branch carried.
 *
 * "A lifelong practice: log time, watch it grow. No finish line, no target date,
 * ever." — the dialog's own words, on screen, while the save stripped the target
 * date as `undefined` and the stored one survived untouched. The field stops
 * being rendered, so nobody could see it, and the engine went on pacing to a day
 * the pursuit had officially stopped having.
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
		// And the create request would refuse a null anyway — the other half of the
		// same rule (see `clearable-fields.test.ts`).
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

/**
 * The wiring, scanned rather than mounted — the `plate-section-unlink` idiom.
 * This package has no component harness, the call lives in an `onUpdate` inside
 * a `.svelte` file, and the way it regresses is somebody posting `f.data` again.
 */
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
