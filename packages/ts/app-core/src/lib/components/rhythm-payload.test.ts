import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { zod4 } from 'sveltekit-superforms/adapters';
// Parsed with the real request schemas rather than eyeballed: what these
// builders hand the client has to be something the API accepts, and the requests
// are the only authority on that.
import { CreateRhythmRequest, UpdateRhythmRequest, type Rhythm } from '@pendi/types';
import { rhythmCreatePayload, rhythmFormSeed, rhythmUpdatePayload } from './rhythm-payload.js';

/**
 * A rhythm with all three clearable fields SET, so "the box is empty" and "the
 * row has nothing" are never the same starting point.
 */
const SAVED: Rhythm = {
	id: 'r1',
	label: 'Beat Saber',
	category: 'play',
	lastDoneAt: '2026-08-01',
	cadenceDays: 14,
	tags: ['vr', 'cardio'],
	amenityLabel: 'VR headset',
	notes: 'in the garage',
	archived: false,
	createdAt: '2026-07-01T00:00:00.000Z'
};

/** The form as it stands after opening the editor on `SAVED` and touching
 *  nothing — the starting point for every "emptied" case below. */
const untouched = (): CreateRhythmRequest => rhythmFormSeed(SAVED, null);

describe('the seeding, which is what makes an empty box mean anything', () => {
	/**
	 * The trap, stated as the fact it is. `sveltekit-superforms` defaults every
	 * NULLABLE field to `null`, so a form built on the UPDATE request would open
	 * holding three clears and submit them for a rhythm nobody edited — including
	 * a `cadenceDays: null` that silently hands the category default back to
	 * somebody who had deliberately chosen their own gap.
	 */
	it('is why the form is built on the create request, not the update one', () => {
		const trap = zod4(UpdateRhythmRequest).defaults;
		expect(trap.lastDoneAt).toBeNull();
		expect(trap.cadenceDays).toBeNull();
		expect(trap.notes).toBeNull();

		const safe = zod4(CreateRhythmRequest).defaults;
		expect(safe.lastDoneAt).toBeUndefined();
		expect(safe.cadenceDays).toBeUndefined();
		expect(safe.notes).toBeUndefined();
	});

	it('opens on the stored values, so nothing is empty for the wrong reason', () => {
		expect(untouched()).toMatchObject({
			lastDoneAt: '2026-08-01',
			cadenceDays: 14,
			notes: 'in the garage'
		});
	});

	/**
	 * The whole seeding claim, through the shape superforms actually starts a form
	 * on: `defaults(seed, adapter)` is the adapter's own defaults with the seed
	 * laid over them. Modelled rather than called, because `sveltekit-superforms`'s
	 * root entry pulls in a `.svelte` file this package's plugin-free vitest cannot
	 * load; the adapter half is the real one, and it is the half that would carry a
	 * null.
	 */
	it('submits no clear at all for a rhythm nobody edited', () => {
		const opened: CreateRhythmRequest = {
			...zod4(CreateRhythmRequest).defaults,
			...untouched()
		};
		const patch = rhythmUpdatePayload(opened);
		expect(patch.lastDoneAt).toBe('2026-08-01');
		expect(patch.cadenceDays).toBe(14);
		expect(patch.notes).toBe('in the garage');
		expect(UpdateRhythmRequest.safeParse(patch).success).toBe(true);
	});

	it('restates the category, tags and archive flag it was opened with', () => {
		// `UpdateRhythmRequest` strips their `.default()`s so absent means absent —
		// which only helps if the form is not sending a default of its own. Renaming
		// a rhythm must not drop its category or its tags or un-archive it.
		const patch = rhythmUpdatePayload({ ...untouched(), label: 'Beat Saber (Quest)' });
		expect(patch).toMatchObject({ category: 'play', tags: ['vr', 'cardio'], archived: false });
	});
});

/**
 * The three fields, each read through its own lens so the assertions stay typed
 * rather than indexing the patch by a string.
 *
 * `empty` is what the CONTROL actually produces. The DateField's clear button
 * sets `undefined` by its own documented contract; the Stepper keeps an optional
 * number genuinely blank as `undefined` (`allowEmpty`, never coerced to 0); an
 * emptied textarea holds `''`. All three used to travel as an absent key, which
 * a merge reads as "I didn't touch this".
 */
const CLEARABLE: {
	name: string;
	was: unknown;
	empty: (d: CreateRhythmRequest) => CreateRhythmRequest;
	replaced: (d: CreateRhythmRequest) => CreateRhythmRequest;
	next: unknown;
	read: (p: UpdateRhythmRequest) => unknown;
}[] = [
	{
		name: 'lastDoneAt',
		was: '2026-08-01',
		empty: (d) => ({ ...d, lastDoneAt: undefined }),
		replaced: (d) => ({ ...d, lastDoneAt: '2026-08-09' }),
		next: '2026-08-09',
		read: (p) => p.lastDoneAt
	},
	{
		name: 'cadenceDays',
		was: 14,
		empty: (d) => ({ ...d, cadenceDays: undefined }),
		replaced: (d) => ({ ...d, cadenceDays: 7 }),
		next: 7,
		read: (p) => p.cadenceDays
	},
	{
		name: 'notes',
		was: 'in the garage',
		empty: (d) => ({ ...d, notes: '' }),
		replaced: (d) => ({ ...d, notes: 'batteries are flat' }),
		next: 'batteries are flat',
		read: (p) => p.notes
	}
];

describe('rhythmUpdatePayload — the three fields the editor lets you empty', () => {
	it.each(CLEARABLE)('$name: untouched leaves it alone', (f) => {
		// Restating the stored value IS leaving it alone under a merge, and it is
		// what a seeded form has to hand: the box is not empty, so there is nothing
		// to say beyond what is in it.
		expect(f.read(rhythmUpdatePayload(untouched()))).toBe(f.was);
	});

	it.each(CLEARABLE)('$name: emptied REMOVES it, rather than saying nothing', (f) => {
		expect(f.read(rhythmUpdatePayload(f.empty(untouched())))).toBeNull();
	});

	it.each(CLEARABLE)('$name: a value replaces it', (f) => {
		expect(f.read(rhythmUpdatePayload(f.replaced(untouched())))).toBe(f.next);
	});

	it.each(CLEARABLE)('$name: the clear is a word the request type carries', (f) => {
		const parsed = UpdateRhythmRequest.parse(rhythmUpdatePayload(f.empty(untouched())));
		expect(f.read(parsed)).toBeNull();
	});

	/**
	 * The one whose absence is not nothing. An absent `cadenceDays` means "use the
	 * gentle per-category default", so removing a number is the ONLY way back to
	 * that default — and while the clear could not travel, the default was
	 * unreachable for good once anybody had set a gap.
	 */
	it('hands the category default back when the ideal gap is emptied', () => {
		expect(rhythmUpdatePayload({ ...untouched(), cadenceDays: undefined }).cadenceDays).toBeNull();
	});

	it('un-logs a rhythm back to “never done yet” when the date is cleared', () => {
		expect(rhythmUpdatePayload({ ...untouched(), lastDoneAt: undefined }).lastDoneAt).toBeNull();
	});

	it('reads a textarea of nothing but spaces as emptied', () => {
		// The box looks empty and the person means it. `''` and `'   '` are one
		// gesture typed two ways.
		expect(rhythmUpdatePayload({ ...untouched(), notes: '   ' }).notes).toBeNull();
	});

	it('trims the notes it does keep', () => {
		expect(rhythmUpdatePayload({ ...untouched(), notes: '  in the garage  ' }).notes).toBe(
			'in the garage'
		);
	});

	it('clears all three at once when all three are emptied', () => {
		let data = untouched();
		for (const f of CLEARABLE) data = f.empty(data);
		const parsed = UpdateRhythmRequest.parse(rhythmUpdatePayload(data));
		expect(parsed.lastDoneAt).toBeNull();
		expect(parsed.cadenceDays).toBeNull();
		expect(parsed.notes).toBeNull();
	});
});

describe('rhythmCreatePayload — a new rhythm has nothing to remove', () => {
	const fresh = (): CreateRhythmRequest => rhythmFormSeed(null, null);

	it('leaves an untouched field ABSENT rather than clearing it', () => {
		const payload = rhythmCreatePayload({ ...fresh(), label: 'Clean my desk' });
		expect(payload.lastDoneAt).toBeUndefined();
		expect(payload.cadenceDays).toBeUndefined();
		expect(payload.notes).toBeUndefined();
		expect(CreateRhythmRequest.safeParse(payload).success).toBe(true);
		// And the create request would refuse a null anyway — the other half of the
		// same rule (see `clearable-fields.test.ts`).
		expect(
			CreateRhythmRequest.safeParse({ ...payload, cadenceDays: null }).success,
			'CreateRhythmRequest.cadenceDays must not be nullable'
		).toBe(false);
	});

	it('does not store an empty note as a note', () => {
		// A textarea typed in and emptied again holds `''`, and a note that exists
		// and says nothing is not a note.
		expect(rhythmCreatePayload({ ...fresh(), label: 'Desk', notes: '   ' }).notes).toBeUndefined();
	});

	it('carries what the person did fill in', () => {
		const payload = rhythmCreatePayload({
			...fresh(),
			label: 'Beat Saber',
			lastDoneAt: '2026-08-01',
			cadenceDays: 14,
			notes: '  in the garage  '
		});
		expect(payload).toMatchObject({
			lastDoneAt: '2026-08-01',
			cadenceDays: 14,
			notes: 'in the garage'
		});
		expect(CreateRhythmRequest.safeParse(payload).success).toBe(true);
	});
});

describe('rhythmFormSeed', () => {
	it('takes the rhythm over the prefill, and the prefill over nothing', () => {
		expect(rhythmFormSeed(SAVED, { label: 'Other', cadenceDays: 3 })).toMatchObject({
			label: 'Beat Saber',
			cadenceDays: 14
		});
		expect(rhythmFormSeed(null, { label: 'Other', cadenceDays: 3 })).toMatchObject({
			label: 'Other',
			cadenceDays: 3
		});
	});

	it('starts a new rhythm on “other”, unarchived, with no tags', () => {
		expect(rhythmFormSeed(null, null)).toMatchObject({
			label: '',
			category: 'other',
			tags: [],
			archived: false
		});
	});
});

/**
 * The wiring, scanned rather than mounted — the `plate-section-unlink` idiom.
 * This package has no component harness, the call lives in an `onUpdate` inside
 * a `.svelte` file, and the way it regresses is somebody posting `f.data` again.
 */
describe('the editor posts the assembled payloads', () => {
	const src = () => readFileSync('src/lib/components/rhythm-editor.svelte', 'utf8');

	it('sends the update patch through the builder that can say null', () => {
		expect(src()).toContain('api.updateRhythm(rhythm.id, rhythmUpdatePayload(f.data))');
	});

	it('sends the create request through its own builder', () => {
		expect(src()).toContain('api.createRhythm(rhythmCreatePayload(f.data))');
	});

	it('posts the raw form data to neither port', () => {
		// The bug in one line: `updateRhythm(id, f.data)` sends `undefined` for
		// every emptied field, and `undefined` is "unchanged".
		expect(src()).not.toMatch(/api\.updateRhythm\([^,]+,\s*f\.data\s*\)/);
		expect(src()).not.toMatch(/api\.createRhythm\(\s*f\.data\s*\)/);
	});
});
