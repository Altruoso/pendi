import { describe, it, expect } from 'vitest';
import { zod4 } from 'sveltekit-superforms/adapters';
import {
	TrackerForm,
	trackerCreatePayload,
	trackerFormDefaults,
	trackerFormError,
	trackerFormSeed,
	trackerUpdatePayload,
	type TrackerFormData
} from './tracker-form.js';
import type { TrackerSignalSpec } from '@pendi/types';

const SIGNAL: TrackerSignalSpec = { system: 'plan', metric: 'personalMin', aggregate: 'sum' };

/** A filled-in, valid form; each test perturbs one field. */
function form(over: Partial<TrackerFormData> = {}): TrackerFormData {
	return { ...trackerFormSeed({ name: 'Water', source: 'manual', unit: 'cups' }), ...over };
}

const issuePaths = (input: unknown) =>
	(TrackerForm.safeParse(input).error?.issues ?? []).map((i) => i.path.join('.'));

// ── The daily goal ──────────────────────────────────────────────────────────
// Four states the form has to keep apart: a goal it was given, a goal of zero,
// a goal the person removed, and no goal at all.
describe('the daily goal', () => {
	it('is what superforms would clear on its own, which is why the form is seeded', () => {
		// Not a preference — a fact about the adapter that the seeding exists to
		// defuse. If this ever stops being `null`, `target` stopped being nullable
		// and "remove my goal" went with it.
		expect(zod4(TrackerForm).defaults.target).toBe(null);
	});

	it('survives an untouched form: opening the editor does not remove a goal', () => {
		const untouched = trackerFormDefaults({ name: 'Water', source: 'manual', target: 8 }).data;
		expect(untouched.target).toBe(8);
		expect(trackerUpdatePayload(untouched).target).toBe(8);
	});

	it('stays absent on an untouched form for a tracker that never had one', () => {
		const untouched = trackerFormDefaults({ name: 'Water', source: 'manual' }).data;
		// `null` removes a goal that is not there, which removes nothing.
		expect(untouched.target).toBe(null);
		expect(trackerCreatePayload(untouched).target).toBeUndefined();
	});

	it('is REMOVED when the field is emptied — not left standing as unchanged', () => {
		// The headline: `undefined` here means "unchanged" under the update's merge
		// semantics, so the old goal used to quietly survive every attempt to
		// delete it.
		expect(trackerUpdatePayload(form({ target: null })).target).toBe(null);
	});

	it('keeps a goal of zero, which is a goal and not an empty field', () => {
		// An abstinence goal ("none today"). It is stored, it travels to a
		// comparison, and it blocks that comparison's shared default — none of
		// which happens if the form reads it as "nothing entered".
		expect(trackerUpdatePayload(form({ target: 0 })).target).toBe(0);
		expect(trackerCreatePayload(form({ target: 0 })).target).toBe(0);
	});

	it('rejects a negative instead of clamping it to an abstinence goal', () => {
		expect(issuePaths(form({ target: -2 }))).toContain('target');
		// And the payload builder does not "help": a `-2` that reached it stays
		// `-2` for the validator to refuse. `Math.max(0, …)` here would turn a
		// typo into a goal of zero AND into a refusal of the group's default.
		expect(trackerUpdatePayload(form({ target: -2 })).target).toBe(-2);
		expect(trackerCreatePayload(form({ target: -2 })).target).toBe(-2);
	});

	it('accepts a plain number', () => {
		expect(issuePaths(form({ target: 8 }))).toEqual([]);
		expect(trackerUpdatePayload(form({ target: 8 })).target).toBe(8);
	});

	it('says why a negative is wrong in words, including the blank/zero choice', () => {
		const msg = TrackerForm.safeParse(form({ target: -2 }), { error: trackerFormError }).error
			?.issues[0].message;
		expect(msg).toMatch(/less than zero/);
		expect(msg).toMatch(/blank/);
		expect(msg).toMatch(/0/);
		// And it renames nothing it doesn't own.
		expect(
			TrackerForm.safeParse(form({ name: 'x'.repeat(81) }), { error: trackerFormError }).error
				?.issues[0].message
		).not.toMatch(/daily goal/i);
	});
});

// ── The name ────────────────────────────────────────────────────────────────
describe('the name', () => {
	it('rejects blank and whitespace-only rather than inventing one', () => {
		expect(issuePaths(form({ name: '' }))).toContain('name');
		expect(issuePaths(form({ name: '   ' }))).toContain('name');
	});

	it('rejects a name past the length the server enforces', () => {
		expect(issuePaths(form({ name: 'x'.repeat(81) }))).toContain('name');
		expect(issuePaths(form({ name: 'x'.repeat(80) }))).toEqual([]);
	});

	it('says the same thing once, whether the box is empty or full of spaces', () => {
		const msg = (name: string) =>
			(TrackerForm.safeParse(form({ name }), { error: trackerFormError }).error?.issues ?? []).map(
				(i) => i.message
			);
		// Two stacked sentences about one empty box is a worse answer than either.
		expect(msg('')).toEqual(msg('   '));
		expect(msg('')).toHaveLength(1);
		expect(msg('')[0]).toMatch(/Give it a name/);
	});

	it('trims but never substitutes', () => {
		expect(trackerCreatePayload(form({ name: '  Water  ' })).name).toBe('Water');
		// A blank that somehow reaches the builder stays blank; the form's job is
		// to say so, not to name somebody's tracker for them.
		expect(trackerCreatePayload(form({ name: '   ' })).name).toBe('');
	});
});

// ── The ambient signal ──────────────────────────────────────────────────────
describe('the ambient signal', () => {
	it('is required for a derived tracker', () => {
		expect(issuePaths(form({ source: 'derived', signal: undefined }))).toContain('signal');
	});

	it('is satisfied once the picker resolves to one', () => {
		expect(issuePaths(form({ source: 'derived', signal: SIGNAL }))).toEqual([]);
	});

	it('is irrelevant to a self-logged or external tracker', () => {
		expect(issuePaths(form({ source: 'manual', signal: undefined }))).toEqual([]);
		expect(issuePaths(form({ source: 'external', signal: undefined }))).toEqual([]);
	});

	it('only travels on a derived tracker', () => {
		expect(trackerCreatePayload(form({ source: 'derived', signal: SIGNAL })).signal).toEqual(
			SIGNAL
		);
		expect(trackerCreatePayload(form({ source: 'manual', signal: SIGNAL })).signal).toBeUndefined();
	});
});

// ── The unit ────────────────────────────────────────────────────────────────
describe('the unit', () => {
	it('is the typed one for a self-logged tracker, trimmed, and absent when blank', () => {
		expect(trackerCreatePayload(form({ source: 'manual', unit: '  cups ' })).unit).toBe('cups');
		expect(trackerCreatePayload(form({ source: 'manual', unit: '   ' })).unit).toBeUndefined();
	});

	it("is the catalog signal's own for an ambient tracker", () => {
		const data = form({ source: 'derived', signal: SIGNAL, unit: 'cups' });
		expect(trackerCreatePayload(data, 'min').unit).toBe('min');
		// A fold that changes what the number means passes no unit, and the form
		// must not fall back to the one typed for some other surface.
		expect(trackerCreatePayload(data, '').unit).toBeUndefined();
	});
});
