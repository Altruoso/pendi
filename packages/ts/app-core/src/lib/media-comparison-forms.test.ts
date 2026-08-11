import { describe, expect, it } from 'vitest';
import { CreateMediaComparisonRequest } from '@pendi/types';
import { StartMediaComparisonForm } from './media-comparison-forms.js';

/**
 * The create form's own rules.
 *
 * The bug this exists to stop: the wire DTO's two ids are bare `z.string()`
 * because the SERVICE resolves them, so an unpicked title validated, the POST
 * 400'd, and the person got a generic "couldn't start that just now" for a
 * mistake the form could have named next to the list that asked. The picker is
 * a group of buttons, so there is no blur and no `input` event to catch it any
 * other way.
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

	/** The wire is what the bug was: proving the DTO alone accepts the empty
	 *  string is what proves this layer is load-bearing rather than decorative. */
	it('is stricter than the wire it extends, which is the whole point', () => {
		expect(CreateMediaComparisonRequest.safeParse({ ...valid, mediaId: '' }).success).toBe(true);
		expect(StartMediaComparisonForm.safeParse({ ...valid, mediaId: '' }).success).toBe(false);
	});

	it('takes a fully answered form and produces exactly the request', () => {
		const parsed = StartMediaComparisonForm.parse(valid);
		expect(parsed).toEqual(valid);
		// Still the request's shape, field for field — the manual path and any
		// future assistant path map 1:1 or they will drift.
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
