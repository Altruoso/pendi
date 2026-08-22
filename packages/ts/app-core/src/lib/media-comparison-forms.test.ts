import { describe, expect, it } from 'vitest';
import { CreateMediaComparisonRequest } from '@pendi/types';
import { StartMediaComparisonForm } from './media-comparison-forms.js';

/**
 * The create form's own rules.
 *
 * The wire DTO's two ids are bare `z.string()` because the SERVICE resolves them,
 * so without this layer an unpicked title validates, the POST 400s, and the person
 * gets a generic refusal for a mistake the form could have named beside the list
 * that asked. The picker is a group of buttons: no blur, no `input` event, no other
 * way to catch it.
 */

const valid = {
	scope: 'friend' as const,
	audienceId: 'u2',
	mediaId: 'm1',
	inviteAs: 'participant' as const
};

describe('StartMediaComparisonForm', () => {
	it('refuses an unpicked title, and says so in the form’s own words', () => {
		const r = StartMediaComparisonForm.safeParse({ ...valid, mediaId: '' });
		expect(r.success).toBe(false);
		expect(r.error?.issues.map((i) => i.message)).toContain('Pick one of your titles.');
	});

	it('refuses an unnamed audience the same way', () => {
		const r = StartMediaComparisonForm.safeParse({ ...valid, audienceId: '' });
		expect(r.success).toBe(false);
		expect(r.error?.issues.map((i) => i.message)).toContain('Pick who this is with.');
	});

	/** Proving the DTO alone accepts the empty string is what proves the layer above
	 *  it is load-bearing rather than decorative. */
	it('is stricter than the wire it extends, which is the whole point', () => {
		expect(CreateMediaComparisonRequest.safeParse({ ...valid, mediaId: '' }).success).toBe(true);
		expect(StartMediaComparisonForm.safeParse({ ...valid, mediaId: '' }).success).toBe(false);
	});

	it('takes a fully answered form and produces exactly the request', () => {
		const parsed = StartMediaComparisonForm.parse(valid);
		expect(parsed).toEqual(valid);
		// Field for field: the manual path and any assistant path map 1:1 or drift.
		expect(Object.keys(parsed).sort()).toEqual(
			Object.keys(CreateMediaComparisonRequest.parse(valid)).sort()
		);
	});

	it('keeps inviteAs optional, since absent means participant', () => {
		expect(
			StartMediaComparisonForm.safeParse({ scope: 'friend', audienceId: 'u2', mediaId: 'm1' })
				.success
		).toBe(true);
	});
});
