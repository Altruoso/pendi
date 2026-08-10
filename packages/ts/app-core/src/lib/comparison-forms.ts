import { z } from 'zod';
import { CreateComparisonRequest, InviteToComparisonRequest } from '@pendi/types';
import { capped } from './text-bounds.js';

/**
 * What the comparison forms validate against — starting one, editing the shared
 * metric, and the ceiling on one invitation — as plain zod, outside the
 * components that render it.
 *
 * Here rather than inline for two reasons. These are pure compositions with
 * nothing Svelte in them, so they can be tested without a rune compiler in the
 * way (`tracker-patch.ts` is in this directory for exactly that reason). And
 * they are the one place that decides how the wire's rules are SAID to a
 * person — which is worth being able to break a build over, because every limit
 * below is READ off `@pendi/types` and restated nowhere, and a copy of a limit
 * is a limit that will one day be two different numbers.
 */

/**
 * Free text, taken as typed or pasted and then TOLD whether it fits.
 *
 * `capped` (and the reasoning behind having no `maxlength` on the input at all)
 * lives in `text-bounds.ts`, shared with the exam form and the committed-time
 * form, which state the same sentence about the same kind of field.
 *
 * Three stages, and the order is the whole of it:
 *
 *  1. `.trim()`, so the value judged is the value sent — three spaces is an
 *     empty name here rather than an empty name at the API.
 *  2. this form's own messages, in Pendi's voice.
 *  3. `.pipe()` into the wire field itself, unchanged and unrestated.
 *
 * Stage 3 runs ONLY once the stages before it pass, and that is what keeps
 * zod's stock text off the screen. Zod 4 checks do not abort, so a friendly
 * `.min(1)` layered onto the wire schema yields TWO issues for an empty
 * value — "Too small: expected string to have >=1 characters" above "Give this
 * a name." — and `Form.FieldErrors` renders every entry in that array. A pipe
 * fails on one side or the other, never both.
 */
const nameField = capped(
	z.string().trim().min(1, 'Give this a name.'),
	CreateComparisonRequest.shape.name,
	'name'
).pipe(CreateComparisonRequest.shape.name);

const unitWire = CreateComparisonRequest.shape.unit.unwrap();
/** Same three stages as the name, minus the emptiness check: no unit is a
 *  perfectly good answer. A blank one becomes an absence on the way out —
 *  `undefined` when starting one, `null` when editing one, which is the same
 *  statement in each request's own words. */
const unitField = capped(z.string().trim(), unitWire, 'unit').pipe(unitWire).optional();

const targetWire = CreateComparisonRequest.shape.target.unwrap();
/**
 * The shared daily goal — the one NUMBER a person types here, and so the one
 * that needed words of its own.
 *
 * Not clamping it is the whole point (`Math.max(0, goal)` turned a typed `-5`
 * into a real goal of zero, which is a different and perfectly sayable thing to
 * have asked for), but a refusal is only better than a silent repair if it says
 * something. Left to the wire's `.nonnegative()`, `-5` came back as "Too small:
 * expected number to be >=0", and a number input handed `1e999` — which is a
 * thing people type — came back as "Invalid input: expected number, received
 * number". Both are machine text, and neither names the goal.
 *
 * Same three stages as the text fields, and `.optional()` outermost so that
 * having no shared goal stays a perfectly good answer rather than a blank field
 * being scolded.
 */
const targetField = z
	.number({ error: 'Say the shared goal as a number, or leave it empty for none.' })
	.nonnegative('A daily goal counts up from zero — there is nothing below it to aim for.')
	.pipe(targetWire)
	.optional();

/**
 * Starting one. `CreateComparisonRequest` itself, extended in four places and
 * restated in none.
 *
 * The two ids are `z.string()` on the wire because the SERVICE resolves them
 * and a 400 is what an empty one earns; `.min(1)` here says that same refusal
 * in the form's own words, next to the control that answers it, instead of a
 * round trip. They are piped rather than layered for the reason spelled out
 * above: the wire declares no `min` on them TODAY, so nothing stacks today, and
 * a pipe means nothing stacks the day it does.
 */
export const StartComparisonForm = CreateComparisonRequest.extend({
	audienceId: z
		.string()
		.min(1, 'Pick who this is with.')
		.pipe(CreateComparisonRequest.shape.audienceId),
	trackerId: z
		.string()
		.min(1, 'Pick one of your trackers.')
		.pipe(CreateComparisonRequest.shape.trackerId),
	name: nameField,
	unit: unitField,
	target: targetField
});

/**
 * Editing the shared metric — CREATE's four shared-metric fields, not
 * `UpdateComparisonRequest`.
 *
 * Update is the wire MERGE — every field optional, `null` the eraser — which is
 * the right shape to SEND and exactly the wrong shape to type into: with `name`
 * optional it validates a form that has no name in it at all, and an absent key
 * means "leave the stored name alone", which is not what somebody who just
 * emptied the box is asking for. Update is itself a `.pick()` of Create, so
 * validating the pick and assembling the merge at the call site keeps both
 * halves on one source of truth.
 */
export const EditComparisonForm = CreateComparisonRequest.pick({
	name: true,
	unit: true,
	emoji: true,
	target: true
}).extend({
	name: nameField,
	unit: unitField,
	target: targetField
});

/**
 * The steward's edited fields, assembled into the wire MERGE they have to be
 * sent as.
 *
 * Absent leaves the stored value and `null` CLEARS it, so an emptied box has to
 * send `null` explicitly — otherwise a group that decides to stop measuring
 * itself against a number is stuck with it. This form shows all four fields at
 * once, so there is no absent case here at all: what the form shows is what the
 * comparison becomes.
 *
 * `0` is never the eraser. A goal of zero is a real thing to have set and a
 * different statement from having none, so only `undefined` — the number
 * input's spelling of an empty box — becomes `null`. The trim stands on its own
 * rather than leaning on the schema's, so this function is correct for whatever
 * it is handed.
 */
export function comparisonEditPatch(data: {
	name: string;
	unit?: string;
	emoji?: string;
	target?: number;
}): {
	name: string;
	unit: string | null;
	emoji: string | null;
	target: number | null;
} {
	return {
		name: data.name,
		unit: data.unit?.trim() || null,
		emoji: data.emoji || null,
		target: data.target ?? null
	};
}

/**
 * How many people one invitation may name, read out of the request's JSON
 * Schema because zod gives an array no `maxLength` getter the way it gives a
 * string one. That is a detour, and it is the point: the ceiling is written
 * down once, in `@pendi/types`.
 *
 * `unrepresentable: 'any'` and the `try` cover different failures, and both are
 * wanted. `z.toJSONSchema` throws on a type it cannot represent — a
 * `.transform()` or a `z.date()` added anywhere in the request would do it —
 * and thrown at module scope that kills the page rather than one field. The
 * option turns exactly that branch into an empty `{}`, and where the
 * unrepresentable part is some OTHER field the ceiling even survives. Its
 * remaining throws (a cycle, a duplicate `$id`) the option does not cover, so
 * the `try` is the floor: no ceiling on the list, the server's own refusal, but
 * a page.
 *
 * `undefined` means "no ceiling known", and every reader must treat it as no
 * ceiling rather than as zero.
 */
export const INVITE_MAX: number | undefined = (() => {
	try {
		const ids = z.toJSONSchema(InviteToComparisonRequest, { unrepresentable: 'any' }).properties
			?.userIds;
		return typeof ids === 'object' ? ids.maxItems : undefined;
	} catch {
		return undefined;
	}
})();
