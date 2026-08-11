/**
 * The form schema behind "watch something together" — the wire request itself,
 * extended in one place and restated in none.
 *
 * `CreateMediaComparisonRequest.mediaId` and `.audienceId` are bare
 * `z.string()` on the wire because the SERVICE resolves them and a 400 is what
 * an empty one earns. That is right for the wire and wrong for a form: an empty
 * string parses, `f.valid` comes back true, the POST 400s, and the person who
 * simply had not picked a title yet gets a generic "couldn't start that just
 * now" for a mistake the form could have named next to the control that made
 * it. The picker is a group of buttons rather than an input, so there is no
 * blur, no `input` event and no other moment to catch it in.
 *
 * PIPED rather than layered, which is the same call `comparison-forms.ts`
 * makes and for the same reason: the wire declares no `min` on these today, so
 * nothing stacks today, and a pipe means nothing stacks the day it does.
 *
 * Kept out of the modal so the rules a person meets can be tested without a
 * rune compiler in the way — this package's vitest bypasses the Svelte plugin.
 */
import { z } from 'zod';
import { CreateMediaComparisonRequest } from '@pendi/types';

export const StartMediaComparisonForm = CreateMediaComparisonRequest.extend({
	audienceId: z
		.string()
		.min(1, 'Pick who this is with.')
		.pipe(CreateMediaComparisonRequest.shape.audienceId),
	mediaId: z
		.string()
		.min(1, 'Pick one of your titles.')
		.pipe(CreateMediaComparisonRequest.shape.mediaId)
});
export type StartMediaComparisonForm = z.infer<typeof StartMediaComparisonForm>;
