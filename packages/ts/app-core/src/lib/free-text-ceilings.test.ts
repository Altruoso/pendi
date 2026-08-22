import { describe, expect, it } from 'vitest';
import {
	CreateProjectRequest,
	CreateProjectStepRequest,
	CreateReportRequest,
	OnboardingProfile
} from '@pendi/types';

/**
 * The precondition under every `maxlength` this package took off a free-text input:
 * with no hard stop on the input, the schema's `.max()` is the only ceiling left,
 * so the whole paste survives and the person is told rather than trimmed.
 *
 * That makes it load-bearing UI rather than wire hygiene — and it is one line in
 * another package, easy to relax while tidying a type, after which these fields
 * would accept whatever they were handed with nothing to notice.
 *
 * Asserted against the FULL request schema rather than the field, because that is
 * what `zod4Client(...)` hands the form.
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
