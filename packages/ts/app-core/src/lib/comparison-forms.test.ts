import { describe, expect, it } from 'vitest';
import {
	CreateComparisonRequest,
	InviteToComparisonRequest,
	UpdateComparisonRequest
} from '@pendi/types';
import {
	comparisonEditPatch,
	EditComparisonForm,
	INVITE_MAX,
	StartComparisonForm
} from './comparison-forms.js';

/**
 * These forms exist to say the WIRE's rules in Pendi's voice without keeping a
 * second copy of them, and both halves of that can fail silently.
 *
 * The copy half fails by stacking: zod 4 checks do not abort, so a friendly
 * `.min(1)` layered onto a schema that already has one produces two issues for
 * one empty box, machine text first, and `Form.FieldErrors` renders every entry
 * in the array. Nothing about that is visible to `tsc`, and it is invisible to
 * casual testing too, because whitespace-only input — the case somebody thinks
 * to try — passes the wire's check and shows only the friendly message. So the
 * assertions below count issues, not just look for a message in them.
 *
 * The no-copy half fails by resolving to nothing: every limit here is reflected
 * off `@pendi/types` (`.maxLength`, a JSON Schema `maxItems`), and a reflection
 * that quietly returns `null`/`undefined` leaves the form with no ceiling at
 * all while still type-checking. So the assertions pin the reflected NUMBERS
 * against the request they came from, rather than against literals typed twice.
 */

/** Every message zod produced for one field, in order. */
const issuesFor = (
	result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } },
	field: string
) => (result.error?.issues ?? []).filter((i) => i.path[0] === field).map((i) => i.message);

const startInput = (over: Record<string, unknown> = {}) => ({
	scope: 'friend' as const,
	audienceId: 'u1',
	name: 'Water',
	unit: 'cups',
	emoji: undefined,
	target: undefined,
	trackerId: 't1',
	inviteAs: 'participant' as const,
	...over
});

const editInput = (over: Record<string, unknown> = {}) => ({
	name: 'Water',
	unit: 'cups',
	emoji: undefined,
	target: undefined,
	...over
});

// The wire's own numbers, read the same way the forms read them — so a test
// that passes proves the two agree, not that both match a literal typed here.
const WIRE_NAME_MAX = CreateComparisonRequest.shape.name.maxLength;
const WIRE_UNIT_MAX = CreateComparisonRequest.shape.unit.unwrap().maxLength;

describe('the shared metric name', () => {
	it('answers an empty name with exactly one message, and it is ours', () => {
		for (const [label, form] of [
			['start', StartComparisonForm],
			['edit', EditComparisonForm]
		] as const) {
			const r = form.safeParse(
				label === 'start' ? startInput({ name: '' }) : editInput({ name: '' })
			);
			expect(r.success, label).toBe(false);
			// One entry, not two: the wire's `min(1)` must never reach the screen
			// above ours. This is the assertion the `.pipe()` shape exists for.
			expect(issuesFor(r, 'name'), label).toEqual(['Give this a name.']);
		}
	});

	it('refuses a name of spaces, with the same one message', () => {
		for (const [label, form] of [
			['start', StartComparisonForm],
			['edit', EditComparisonForm]
		] as const) {
			const r = form.safeParse(
				label === 'start' ? startInput({ name: '   ' }) : editInput({ name: '   ' })
			);
			expect(r.success, label).toBe(false);
			expect(issuesFor(r, 'name'), label).toEqual(['Give this a name.']);
		}
	});

	it('sends the trimmed name, so what was judged is what travels', () => {
		const r = StartComparisonForm.safeParse(startInput({ name: '  Water  ' }));
		expect(r.success).toBe(true);
		expect(r.data?.name).toBe('Water');
		const e = EditComparisonForm.safeParse(editInput({ name: '  Water  ' }));
		expect(e.success).toBe(true);
		expect(e.data?.name).toBe('Water');
	});

	it('quotes the request its own ceiling, once, in our words', () => {
		expect(typeof WIRE_NAME_MAX).toBe('number');
		const tooLong = 'x'.repeat((WIRE_NAME_MAX ?? 0) + 1);
		for (const [label, form] of [
			['start', StartComparisonForm],
			['edit', EditComparisonForm]
		] as const) {
			const r = form.safeParse(
				label === 'start' ? startInput({ name: tooLong }) : editInput({ name: tooLong })
			);
			expect(r.success, label).toBe(false);
			// Exactly one message, and the NUMBER in it is the request's — a
			// reflection that came back `null` would leave the wire's stock "Too
			// big: expected string to have <=80 characters" here instead.
			expect(issuesFor(r, 'name'), label).toEqual([
				`That name is a little long — ${WIRE_NAME_MAX} characters or fewer.`
			]);
		}
	});

	it('takes a name of exactly the ceiling', () => {
		const atMax = 'x'.repeat(WIRE_NAME_MAX ?? 0);
		expect(StartComparisonForm.safeParse(startInput({ name: atMax })).success).toBe(true);
	});

	it('judges the ceiling after the trim, so padding never costs characters', () => {
		const padded = `  ${'x'.repeat(WIRE_NAME_MAX ?? 0)}  `;
		const r = StartComparisonForm.safeParse(startInput({ name: padded }));
		expect(r.success).toBe(true);
		expect(r.data?.name.length).toBe(WIRE_NAME_MAX);
	});
});

describe('the unit', () => {
	it('stays optional — no unit is a real answer', () => {
		expect(StartComparisonForm.safeParse(startInput({ unit: undefined })).success).toBe(true);
		expect(StartComparisonForm.safeParse(startInput({ unit: '' })).success).toBe(true);
		expect(EditComparisonForm.safeParse(editInput({ unit: undefined })).success).toBe(true);
	});

	it('quotes the request its own ceiling, once, in our words', () => {
		expect(typeof WIRE_UNIT_MAX).toBe('number');
		const tooLong = 'u'.repeat((WIRE_UNIT_MAX ?? 0) + 1);
		for (const [label, form] of [
			['start', StartComparisonForm],
			['edit', EditComparisonForm]
		] as const) {
			const r = form.safeParse(
				label === 'start' ? startInput({ unit: tooLong }) : editInput({ unit: tooLong })
			);
			expect(r.success, label).toBe(false);
			expect(issuesFor(r, 'unit'), label).toEqual([
				`That unit is a little long — ${WIRE_UNIT_MAX} characters or fewer.`
			]);
		}
	});

	it('sends the trimmed unit', () => {
		const r = StartComparisonForm.safeParse(startInput({ unit: '  cups  ' }));
		expect(r.success).toBe(true);
		expect(r.data?.unit).toBe('cups');
	});
});

describe('the two pickers', () => {
	it('name what is missing, once each, in the words of the control that asks', () => {
		const r = StartComparisonForm.safeParse(startInput({ audienceId: '', trackerId: '' }));
		expect(r.success).toBe(false);
		expect(issuesFor(r, 'audienceId')).toEqual(['Pick who this is with.']);
		expect(issuesFor(r, 'trackerId')).toEqual(['Pick one of your trackers.']);
	});

	it('has no picker to answer on the edit form — the audience is not editable', () => {
		expect('audienceId' in EditComparisonForm.shape).toBe(false);
		expect('trackerId' in EditComparisonForm.shape).toBe(false);
	});
});

describe('the shared daily goal', () => {
	it('keeps a typed zero as a goal OF zero, and refuses a negative', () => {
		expect(StartComparisonForm.safeParse(startInput({ target: 0 })).data?.target).toBe(0);
		expect(StartComparisonForm.safeParse(startInput({ target: -5 })).success).toBe(false);
		expect(EditComparisonForm.safeParse(editInput({ target: 0 })).data?.target).toBe(0);
		expect(EditComparisonForm.safeParse(editInput({ target: -5 })).success).toBe(false);
	});
});

describe('the invitation ceiling', () => {
	it('is the number the request declares, not a copy of it', () => {
		expect(typeof INVITE_MAX).toBe('number');
		// Read a second way — by finding where the request itself starts refusing —
		// so this fails if the reflection drifts from the rule it reflects.
		const ids = (n: number) => Array.from({ length: n }, (_, i) => `u${i}`);
		expect(InviteToComparisonRequest.safeParse({ userIds: ids(INVITE_MAX ?? 0) }).success).toBe(
			true
		);
		expect(
			InviteToComparisonRequest.safeParse({ userIds: ids((INVITE_MAX ?? 0) + 1) }).success
		).toBe(false);
	});

	it('is 50 today', () => {
		expect(INVITE_MAX).toBe(50);
	});
});

describe('the steward’s save, assembled as the wire merge it is', () => {
	it('sends every field the form showed, so what is on screen is what it becomes', () => {
		expect(comparisonEditPatch({ name: 'Water', unit: 'cups', emoji: '💧', target: 8 })).toEqual({
			name: 'Water',
			unit: 'cups',
			emoji: '💧',
			target: 8
		});
	});

	it('spells an emptied field `null`, because absent would leave the old value', () => {
		expect(comparisonEditPatch({ name: 'Water' })).toEqual({
			name: 'Water',
			unit: null,
			emoji: null,
			target: null
		});
		// A blank box is an emptied field, not a blank value.
		expect(comparisonEditPatch({ name: 'Water', unit: '   ', emoji: '' })).toEqual({
			name: 'Water',
			unit: null,
			emoji: null,
			target: null
		});
	});

	it('never lets a goal of zero be mistaken for a cleared one', () => {
		// The falsy trap: `target || null` would send `null` here and silently
		// delete a goal the steward deliberately set.
		expect(comparisonEditPatch({ name: 'Water', target: 0 }).target).toBe(0);
	});

	it('produces something the update request itself accepts', () => {
		// The assembly is only correct if the wire agrees, so ask it rather than
		// eyeballing the object literal.
		const patch = comparisonEditPatch({ name: 'Water', unit: '  cups ', emoji: '💧', target: 0 });
		expect(patch.unit).toBe('cups');
		expect(UpdateComparisonRequest.safeParse(patch).success).toBe(true);
		expect(UpdateComparisonRequest.safeParse(comparisonEditPatch({ name: 'Water' })).success).toBe(
			true
		);
	});
});

/**
 * The shared daily goal, the one number typed on these surfaces.
 *
 * The clamp that used to live here (`Math.max(0, goal)`) is gone, and its
 * absence is only an improvement if what replaced it SAYS something: a refusal
 * carrying "Too small: expected number to be >=0" has stopped repairing the
 * value silently and started answering in a voice that is not ours. So these
 * assert the words, and count issues the way the rest of this file does — the
 * form's own check and the wire's `.nonnegative()` are both live, and a layered
 * pair would put zod's sentence above ours for exactly this input.
 */
describe('the shared daily goal', () => {
	/** Zod's own words, which this field may never show a person. */
	const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

	const issues = (data: Record<string, unknown>) => {
		const r = EditComparisonForm.safeParse({ name: 'Steps', ...data });
		return r.success ? [] : r.error.issues;
	};

	it('refuses a typed negative in words, once, instead of clamping it to zero', () => {
		const found = issues({ target: -5 });
		expect(found).toHaveLength(1);
		expect(found[0]?.path).toEqual(['target']);
		expect(found[0]?.message).toMatch(/counts up from zero/i);
		expect(found[0]?.message).not.toMatch(STOCK_ZOD);
	});

	it('answers an unreadable number in words too', () => {
		// `Number('1e999')` is `Infinity`, which a number input hands over happily
		// and which zod calls "expected number, received number".
		for (const v of [Number('1e999'), Number.NaN]) {
			const found = issues({ target: v });
			expect(found).toHaveLength(1);
			expect(found[0]?.message).toMatch(/say the shared goal/i);
			expect(found[0]?.message).not.toMatch(STOCK_ZOD);
		}
	});

	it('keeps zero and fractions, which are real goals somebody meant', () => {
		// A goal OF zero is a different statement from having none — it is the
		// thing the old clamp silently manufactured, so it must remain sayable.
		for (const v of [0, 2.5, 10000]) {
			expect(issues({ target: v })).toHaveLength(0);
		}
	});

	it('leaves having no shared goal a perfectly good answer', () => {
		expect(issues({})).toHaveLength(0);
		expect(issues({ target: undefined })).toHaveLength(0);
	});

	it('says the same things on the start form, which is where a goal is first typed', () => {
		const start = (target: unknown) =>
			StartComparisonForm.safeParse({
				scope: 'friend',
				audienceId: 'u1',
				name: 'Steps',
				trackerId: 't1',
				target
			});
		const r = start(-5);
		expect(r.success).toBe(false);
		if (!r.success) {
			expect(r.error.issues).toHaveLength(1);
			expect(r.error.issues[0]?.message).toMatch(/counts up from zero/i);
		}
		expect(start(0).success).toBe(true);
		expect(start(undefined).success).toBe(true);
	});

	it('still refuses everything the request refuses', () => {
		// The form may be kinder in WORDS, never in what it lets through.
		for (const v of [-5, -0.1, Number('1e999')]) {
			const wire = CreateComparisonRequest.safeParse({
				scope: 'friend',
				audienceId: 'u1',
				name: 'Steps',
				trackerId: 't1',
				target: v
			}).success;
			expect(issues({ target: v }).length === 0).toBe(wire);
		}
	});
});
