import { describe, expect, it } from 'vitest';
import {
	CreateProjectRequest,
	CreateProjectStepRequest,
	CreateReportRequest,
	OnboardingProfile
} from '@pendi/types';

/**
 * The precondition under every `maxlength` this package took off a free-text
 * input.
 *
 * A hard stop on the input is not feedback — while typing, the character that
 * never appears is an absence, and on a paste it is silent truncation, the
 * machine keeping the first N characters and discarding the rest without a word.
 * So the attributes came off, everywhere the field is a name, a note, a title or
 * a description. What makes that safe is that the ceiling did NOT come off: the
 * schema each form validates against still refuses an over-long value, so the
 * whole paste survives and the person is told rather than trimmed.
 *
 * Which makes the schema's `.max()` load-bearing UI, not just wire hygiene. It
 * is also one line in another package, easy to relax while tidying a type, and
 * relaxing it would leave these fields with no ceiling anywhere and no way to
 * notice — the form would simply start accepting whatever it was handed. This is
 * the test that goes red instead.
 *
 * Asserted against the FULL request schema rather than the field, because the
 * full schema is what `zod4Client(...)` hands the form, and the field alone
 * cannot show that the form's own validator is what refuses.
 */

/** The smallest profile that parses, so `bio` is the only thing under test. */
const A_PROFILE = {
	name: 'Sam',
	age: 30,
	sex: 'female',
	wake: '07:00',
	sleep: '23:00',
	location: { label: 'Pune' }
} as const;

const CASES = [
	{
		field: 'OnboardingProfile.bio',
		max: OnboardingProfile.shape.bio.unwrap().maxLength,
		parse: (v: string) => OnboardingProfile.safeParse({ ...A_PROFILE, bio: v }).success
	},
	{
		field: 'CreateProjectRequest.description',
		max: CreateProjectRequest.shape.description.unwrap().maxLength,
		parse: (v: string) =>
			CreateProjectRequest.safeParse({ title: 'Thesis', description: v }).success
	},
	{
		field: 'CreateProjectStepRequest.note',
		max: CreateProjectStepRequest.shape.note.unwrap().maxLength,
		parse: (v: string) =>
			CreateProjectStepRequest.safeParse({ title: 'Draft the outline', note: v }).success
	},
	{
		field: 'CreateReportRequest.note',
		max: CreateReportRequest.shape.note.unwrap().maxLength,
		parse: (v: string) =>
			CreateReportRequest.safeParse({
				kind: 'message',
				targetId: 'msg1',
				reason: 'harassment',
				note: v
			}).success
	}
] as const;

describe('the free-text fields whose hard stop came off', () => {
	for (const { field, max, parse } of CASES) {
		describe(field, () => {
			it('still declares a ceiling', () => {
				expect(max).not.toBeNull();
			});

			it('refuses one character over it — the paste the input no longer truncates', () => {
				expect(parse('x'.repeat(max! + 1))).toBe(false);
			});

			it('takes everything up to it, so the ceiling is the only thing that changed', () => {
				expect(parse('x'.repeat(max!))).toBe(true);
				expect(parse('')).toBe(true);
			});
		});
	}
});
