import { z } from 'zod';
import { CreateComparisonRequest, InviteToComparisonRequest } from '@pendi/types';
import { capped } from './form-copy.js';

/**
 * What the comparison forms validate against — starting one, editing the shared
 * metric, and the ceiling on one invitation — as plain zod, outside the components
 * that render it so it can be tested without a rune compiler in the way. Every
 * limit below is READ off `@pendi/types` and restated nowhere.
 */

/**
 * Free text, taken as typed or pasted and then TOLD whether it fits (`capped`, and
 * the reasoning for putting no `maxlength` on the input, live in `form-copy.ts`).
 * `.trim()` first, so the value judged is the value sent; then this form's own
 * words; then a `.pipe()` into the wire field.
 *
 * **Piped, not layered.** Zod 4 checks do not abort, so a friendly `.min(1)` laid
 * onto the wire schema yields TWO issues for an empty value and `Form.FieldErrors`
 * renders both — Pendi's sentence under "Too small: expected string to have >=1
 * characters".
 */
const nameField = capped(
	z.string().trim().min(1, 'Give this a name.'),
	CreateComparisonRequest.shape.name,
	'name'
).pipe(CreateComparisonRequest.shape.name);

const unitWire = CreateComparisonRequest.shape.unit.unwrap();
/** As the name, minus the emptiness check: no unit is a perfectly good answer. A
 *  blank one becomes an ABSENCE on the way out — `undefined` when starting one,
 *  `null` when editing one, which is the same statement in each request's words. */
const unitField = capped(z.string().trim(), unitWire, 'unit').pipe(unitWire).optional();

const targetWire = CreateComparisonRequest.shape.target.unwrap();
/**
 * The shared daily goal. **Not clamped**: `Math.max(0, goal)` turns a typed `-5`
 * into a real goal of zero, which is a different and perfectly sayable thing to
 * have asked for. A refusal is only better than a silent repair if it says
 * something, though, and the wire's `.nonnegative()` answers `-5` with "Too small:
 * expected number to be >=0" and `1e999`, which people do type, with "Invalid
 * input: expected number, received number".
 *
 * `.optional()` outermost, so having no shared goal stays a good answer rather than
 * a blank field being scolded.
 */
const targetField = z
	.number({ error: 'Say the shared goal as a number, or leave it empty for none.' })
	.nonnegative('A daily goal counts up from zero — there is nothing below it to aim for.')
	.pipe(targetWire)
	.optional();

/**
 * Starting one. The two ids are `z.string()` on the wire because the SERVICE
 * resolves them and a 400 is what an empty one earns; `.min(1)` says that same
 * refusal in the form's own words, next to the control that answers it, instead of
 * a round trip. Piped, so nothing stacks the day the wire declares a `min` too.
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
 * Editing the shared metric — CREATE's shared-metric fields, **not**
 * `UpdateComparisonRequest`. Update is the wire MERGE, every field optional and
 * `null` the eraser, which is the right shape to SEND and exactly the wrong one to
 * type into: an absent `name` means "leave the stored name alone", which is not
 * what somebody who just emptied the box is asking for.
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
 * The steward's edited fields, assembled into the wire MERGE. Absent leaves the
 * stored value and `null` CLEARS it, so an emptied box has to send `null`
 * explicitly or a group that decides to stop measuring itself against a number is
 * stuck with it. This form shows every field at once, so there is no absent case:
 * what the form shows is what the comparison becomes.
 *
 * **`0` is never the eraser.** A goal of zero is a real thing to have set and a
 * different statement from having none, so only `undefined` — the number input's
 * spelling of an empty box — becomes `null`.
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
 * How many people one invitation may name, read out of the request's JSON Schema
 * because zod gives an array no `maxLength` getter the way it gives a string one.
 * `undefined` means no ceiling KNOWN, and every reader must treat that as no
 * ceiling rather than as zero.
 *
 * `unrepresentable: 'any'` and the `try` cover different throws, and both are
 * wanted. `z.toJSONSchema` throws on a type it cannot represent — a `.transform()`
 * or a `z.date()` added anywhere in the request — which at module scope kills the
 * page rather than one field; the option turns that branch into an empty `{}`, and
 * where the unrepresentable part is some OTHER field the ceiling even survives. The
 * `try` is the floor for what the option does not cover (a cycle, a duplicate
 * `$id`): no ceiling on the list, the server's own refusal, but a page.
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
