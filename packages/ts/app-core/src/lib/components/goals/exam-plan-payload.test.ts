import { describe, expect, it } from 'vitest';
// Parsed with the real request schemas, not eyeballed: the point of these
// functions is that what they hand the client is something the API will accept,
// and `CreateExamPlanRequest` is the only authority on that.
import { CreateExamPlanRequest, UpdateExamPlanRequest, type Weekday } from '@pendi/types';
import {
	coachingCreate,
	coachingUpdate,
	windowLabel,
	windowsPayload,
	type CoachingDraft
} from './exam-plan-payload.js';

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
