import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
// Parsed with the real request schemas, not eyeballed: the point of these
// functions is that what they hand the client is something the API will accept,
// and `CreateExamPlanRequest` is the only authority on that.
import { CreateExamPlanRequest, UpdateExamPlanRequest, type Weekday } from '@pendi/types';
import {
	CadencePerWeekField,
	coachingCreate,
	coachingUpdate,
	DurationMinField,
	examDateCreate,
	examDateUpdate,
	ExamLabelField,
	windowLabel,
	windowsPayload,
	type CoachingDraft
} from './exam-plan-payload.js';

/**
 * Zod's own words, which none of these fields may ever show a person: "Too big:
 * expected number to be <=480", "Invalid input: expected int, received number",
 * "Invalid input: expected number, received number" (that last one is what
 * `Infinity` reads as). Matching this pattern is the failure.
 */
const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

/** The sentence this schema answers `v` with, or `''` if it accepted it. */
function refusal(schema: z.ZodType, v: unknown): string {
	const r = schema.safeParse(v);
	return r.success ? '' : (r.error.issues[0]?.message ?? '');
}

const coaching = (over: Partial<CoachingDraft> = {}): CoachingDraft => ({
	on: true,
	days: ['MO', 'WE', 'FR'] as Weekday[],
	start: '18:00',
	end: '20:00',
	...over
});

describe('windowLabel', () => {
	it('names the part of the day from the start hour', () => {
		expect(windowLabel('00:00')).toBe('Morning');
		expect(windowLabel('11:59')).toBe('Morning');
		expect(windowLabel('12:00')).toBe('Afternoon');
		expect(windowLabel('15:59')).toBe('Afternoon');
		expect(windowLabel('16:00')).toBe('Evening');
		expect(windowLabel('19:59')).toBe('Evening');
		expect(windowLabel('20:00')).toBe('Night');
		expect(windowLabel('23:00')).toBe('Night');
	});
});

describe('windowsPayload', () => {
	it('sends every window the person can see', () => {
		const out = windowsPayload([
			{ start: '09:00', end: '12:00' },
			{ start: '14:00', end: '17:00' }
		]);
		expect(out).toEqual([
			{ label: 'Morning', start: '09:00', end: '12:00' },
			{ label: 'Afternoon', start: '14:00', end: '17:00' }
		]);
	});

	/**
	 * The bug this replaced: rows with a blank start were FILTERED OUT, so a
	 * window sitting on screen was missing from what got saved with nothing said
	 * about it — and when it was the only row, `windows: []` went out and
	 * `CreateExamPlanRequest.windows.min(1)` refused the whole save as a generic
	 * failure attached to no field at all.
	 *
	 * Both halves are asserted: nothing is dropped, and nothing ever assembles
	 * into the empty array the DTO rejects.
	 */
	it('never drops a row, so a half-filled window can never vanish or empty the list', () => {
		expect(windowsPayload([{ start: '', end: '' }])).toHaveLength(1);
		expect(
			windowsPayload([
				{ start: '09:00', end: '12:00' },
				{ start: '', end: '' }
			])
		).toHaveLength(2);
	});

	it('assembles into something CreateExamPlanRequest accepts', () => {
		const parsed = CreateExamPlanRequest.safeParse({
			label: 'CAT',
			windows: windowsPayload([{ start: '09:00', end: '12:00' }]),
			durationMin: 60,
			cadencePerWeek: 4
		});
		expect(parsed.success).toBe(true);
	});
});

describe('coachingCreate', () => {
	it('sends the classes when the switch is on', () => {
		expect(coachingCreate(coaching())).toEqual({
			days: ['MO', 'WE', 'FR'],
			start: '18:00',
			end: '20:00'
		});
	});

	it('sends nothing when the switch is off — self-study only', () => {
		expect(coachingCreate(coaching({ on: false }))).toBeUndefined();
	});

	it('copies the days rather than aliasing the form’s own array', () => {
		const days: Weekday[] = ['MO'];
		const out = coachingCreate(coaching({ days }));
		days.push('TU');
		expect(out?.days).toEqual(['MO']);
	});

	it('produces a coaching block CreateExamPlanRequest accepts', () => {
		const parsed = CreateExamPlanRequest.safeParse({
			label: 'CAT',
			coaching: coachingCreate(coaching())
		});
		expect(parsed.success).toBe(true);
	});
});

describe('coachingUpdate', () => {
	it('drops coaching with an explicit null when the switch is turned off', () => {
		// `null` is the only value that reaches "no coaching" through a merge, and
		// turning the switch off is a person asking for exactly that.
		expect(coachingUpdate(coaching({ on: false }))).toBeNull();
	});

	it('sends the classes when the switch is on', () => {
		expect(coachingUpdate(coaching({ days: ['TU', 'TH'] as Weekday[] }))).toEqual({
			days: ['TU', 'TH'],
			start: '18:00',
			end: '20:00'
		});
	});

	/**
	 * THE regression this module exists for.
	 *
	 * The form used to send `coachingPayload() ?? null`, and `coachingPayload()`
	 * returned `undefined` both when the switch was off AND when it was on with
	 * no days ticked. So unticking your last class day on a plan that already had
	 * coaching DELETED the coaching on save — the switch still reading "on", no
	 * warning, nothing to undo it with.
	 *
	 * `undefined` is the answer here because the field is omitted from the patch
	 * entirely, and `UpdateExamPlanRequest.coaching` leaves an omitted field
	 * exactly as it was. Asserting `not.toBeNull()` alone would pass for the
	 * object too, so both are pinned.
	 */
	it('says nothing at all when the switch is on with no class days, rather than erasing', () => {
		const out = coachingUpdate(coaching({ days: [] }));
		expect(out).toBeUndefined();
		expect(out).not.toBeNull();
	});

	/**
	 * The end-to-end shape of the same claim: the patch the dialog would send in
	 * that state, parsed by the real schema, must not carry a `coaching` key.
	 * A `null` here is a stored coaching block deleted on the server.
	 */
	it('leaves `coaching` out of the patch entirely in that state', () => {
		const drop = coachingUpdate(coaching({ days: [] }));
		const patch = {
			label: 'CAT',
			...(drop !== undefined ? { coaching: drop } : {})
		};
		expect('coaching' in patch).toBe(false);
		const parsed = UpdateExamPlanRequest.parse(patch);
		expect(parsed.coaching).toBeUndefined();
	});

	it('still carries an explicit null through the same patch when the switch is off', () => {
		const drop = coachingUpdate(coaching({ on: false }));
		const patch = {
			label: 'CAT',
			...(drop !== undefined ? { coaching: drop } : {})
		};
		expect(UpdateExamPlanRequest.parse(patch).coaching).toBeNull();
	});
});

/**
 * The exam's own date — a field whose form schema says out loud that `""` is a
 * real answer ("Optional, so `''` is a real answer"), while the dialog sent
 * `d.examDate || undefined` and folded that answer into silence.
 *
 * `UpdateExamPlanRequest` is a MERGE, so an absent key leaves the stored date
 * alone: clearing a date entered by mistake reached the server as "I didn't
 * touch this", the plan kept pacing to the wrong day, and reopening the dialog
 * showed the date still in the box. The gesture existed and could not travel.
 */
describe('examDateUpdate', () => {
	it('leaves the stored date alone by restating it, when nobody touched the box', () => {
		// The box is seeded from the plan (`plan.examDate ?? ''`), so an untouched
		// field carries the stored date and sending it back changes nothing.
		expect(examDateUpdate('2026-11-29')).toBe('2026-11-29');
	});

	it('REMOVES the date with an explicit null when the box is emptied', () => {
		const out = examDateUpdate('');
		expect(out).toBeNull();
		// `undefined` is the bug this replaced, and it is not merely "not null":
		// it is the value that would be dropped by `JSON.stringify` on the way out.
		expect(out).not.toBeUndefined();
	});

	it('replaces the date with a new one', () => {
		expect(examDateUpdate('2027-01-15')).toBe('2027-01-15');
	});

	/**
	 * The end-to-end shape of the same claim, through the schema that has to
	 * accept it: a `null` here is a stored date deleted on the server, and a patch
	 * the API refuses would be no clear at all.
	 */
	it('assembles into a patch UpdateExamPlanRequest reads as a clear', () => {
		const parsed = UpdateExamPlanRequest.parse({
			label: 'CAT',
			examDate: examDateUpdate('')
		});
		expect(parsed.examDate).toBeNull();
		expect(
			UpdateExamPlanRequest.parse({ label: 'CAT', examDate: examDateUpdate('2026-11-29') })
		).toHaveProperty('examDate', '2026-11-29');
	});
});

describe('examDateCreate', () => {
	it('says nothing when the date is not known yet', () => {
		// A plan being made has nothing to remove, and `CreateExamPlanRequest`
		// would refuse a `null` anyway — the create shapes stay non-nullable.
		expect(examDateCreate('')).toBeUndefined();
		expect(CreateExamPlanRequest.safeParse({ label: 'CAT', examDate: null }).success).toBe(false);
	});

	it('carries the date when it is', () => {
		expect(examDateCreate('2026-11-29')).toBe('2026-11-29');
		expect(
			CreateExamPlanRequest.safeParse({ label: 'CAT', examDate: examDateCreate('2026-11-29') })
				.success
		).toBe(true);
	});
});

/**
 * The wiring, scanned rather than mounted — the `plate-section-unlink` idiom.
 * This package has no component harness, the call lives in an `onUpdate` inside
 * a `.svelte` file, and the way it regresses is somebody typing `|| undefined`
 * back in.
 */
describe('the dialog sends the date through these', () => {
	const src = () => readFileSync('src/lib/components/goals/exam-plan-dialog.svelte', 'utf8');

	it('uses the three-branch builder on the edit path', () => {
		expect(src()).toContain('examDate: examDateUpdate(d.examDate)');
	});

	it('uses the create builder on the create path', () => {
		expect(src()).toContain('examDate: examDateCreate(d.examDate)');
	});

	it('leaves no `|| undefined` folding the clear back into silence', () => {
		expect(src()).not.toMatch(/examDate:\s*d\.examDate\s*\|\|\s*undefined/);
	});
});

/**
 * The two number fields, and the sentences they refuse with.
 *
 * These values are what typing does, not what a hostile client sends: `Stepper`
 * commits a typed value UNCLAMPED and clamps only on blur, so `9999`, `3.5` or
 * `1e999` answered with Enter — implicit submit, no blur — arrives at the schema
 * exactly as typed. Every case below is therefore a sentence a person can end up
 * reading under a field, and zod's own text is not one of those sentences.
 */
describe('DurationMinField', () => {
	it('accepts what the stepper offers', () => {
		for (const v of [15, 60, 105, 480]) expect(DurationMinField.safeParse(v).success).toBe(true);
	});

	it('answers a typed-in value above the bound in its own words', () => {
		const m = refusal(DurationMinField, 9999);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/eight hours/i);
	});

	it('answers a fractional value in its own words', () => {
		const m = refusal(DurationMinField, 45.5);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/whole minutes/i);
	});

	it('answers a value below the bound in its own words', () => {
		const m = refusal(DurationMinField, 5);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/fifteen minutes/i);
	});

	it('answers what `1e999` becomes, rather than "expected number, received number"', () => {
		expect(Number('1e999')).toBe(Infinity);
		const m = refusal(DurationMinField, Number('1e999'));
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/how long/i);
	});
});

describe('CadencePerWeekField', () => {
	it('accepts every count a week has room for', () => {
		for (const v of [1, 4, 7]) expect(CadencePerWeekField.safeParse(v).success).toBe(true);
	});

	it('answers a count past the end of the week in its own words', () => {
		const m = refusal(CadencePerWeekField, 9999);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/seven/i);
	});

	it('answers a fractional count in its own words', () => {
		const m = refusal(CadencePerWeekField, 3.5);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/whole sessions/i);
	});

	it('answers a week with no sessions in it in its own words', () => {
		const m = refusal(CadencePerWeekField, 0);
		expect(m).not.toMatch(STOCK_ZOD);
		expect(m).toMatch(/at least one session/i);
	});
});

/**
 * The bounds are the API's, not ours to invent. A field that refuses warmly at a
 * number the server would have accepted is its own kind of lie, and one that
 * accepts what the server refuses spends a round trip to say so.
 */
describe('the field bounds match what the API enforces', () => {
	it('agrees with `CreateExamPlanRequest` at every edge', () => {
		const req = (over: Record<string, unknown>) =>
			CreateExamPlanRequest.safeParse({
				label: 'CAT',
				windows: [{ label: 'Evening', start: '17:00', end: '19:00' }],
				durationMin: 60,
				cadencePerWeek: 4,
				...over
			}).success;
		for (const v of [14, 15, 480, 481, 60.5]) {
			expect(DurationMinField.safeParse(v).success).toBe(req({ durationMin: v }));
		}
		for (const v of [0, 1, 7, 8, 3.5]) {
			expect(CadencePerWeekField.safeParse(v).success).toBe(req({ cadencePerWeek: v }));
		}
	});
});

/**
 * The name, whose ceiling is READ off the request rather than restated — so the
 * number never appears in this file either. A test that hardcoded `80` would be
 * a third copy of the very thing the field exists to stop having copies of.
 */
describe('ExamLabelField', () => {
	const MAX = CreateExamPlanRequest.shape.label.unwrap().maxLength ?? 0;

	it('reads its ceiling off the request instead of carrying its own', () => {
		expect(MAX).toBeGreaterThan(0);
		expect(ExamLabelField.safeParse('a'.repeat(MAX)).success).toBe(true);
		expect(ExamLabelField.safeParse('a'.repeat(MAX + 1)).success).toBe(false);
	});

	it('says which field is too long, in words, naming the ceiling', () => {
		const m = refusal(ExamLabelField, 'a'.repeat(MAX + 1));
		expect(m).toBe(`That name is a little long — ${MAX} characters or fewer.`);
		expect(m).not.toMatch(STOCK_ZOD);
	});

	it('keeps the whole of a long paste for the person to cut down', () => {
		// The refusal is the point: nothing is truncated on the way through, so
		// the words are all still in the box when the message appears.
		const typed = 'a'.repeat(MAX + 40);
		const r = ExamLabelField.safeParse(typed);
		expect(r.success).toBe(false);
		expect(typed).toHaveLength(MAX + 40);
	});

	it('asks for a name rather than reporting an empty string', () => {
		for (const blank of ['', '   ']) {
			const m = refusal(ExamLabelField, blank);
			expect(m).toMatch(/give it a name/i);
			expect(m).not.toMatch(STOCK_ZOD);
		}
	});

	it('trims, so the name judged is the name sent', () => {
		expect(ExamLabelField.parse('  CAT  ')).toBe('CAT');
	});
});
