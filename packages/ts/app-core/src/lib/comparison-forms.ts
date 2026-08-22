import { z } from 'zod';
import { CreateComparisonRequest, InviteToComparisonRequest } from '@pendi/types';
import { capped } from './form-copy.js';

/**
 * The comparison forms, as plain zod outside the components that render them so
 * they can be tested without a rune compiler in the way. Every limit below is READ
 * off `@pendi/types` and restated nowhere.
 */

/**
 * Free text, taken as typed and then TOLD whether it fits (`capped` lives in
 * `form-copy.ts`). `.trim()` first, so the value judged is the value sent.
 *
 * **Piped into the wire field, not layered over it.** Zod 4 checks do not abort, so
 * a friendly `.min(1)` yields TWO issues for an empty value and `Form.FieldErrors`
 * renders both.
 */
const nameField = capped(
	z.string().trim().min(1, 'Give this a name.'),
	CreateComparisonRequest.shape.name,
	'name'
).pipe(CreateComparisonRequest.shape.name);

const unitWire = CreateComparisonRequest.shape.unit.unwrap();
/** No unit is a perfectly good answer, and a blank one becomes an ABSENCE on the way
 *  out: `undefined` when starting one, `null` when editing one. */
const unitField = capped(z.string().trim(), unitWire, 'unit').pipe(unitWire).optional();

const targetWire = CreateComparisonRequest.shape.target.unwrap();
/**
 * **Not clamped**: `Math.max(0, goal)` turns a typed `-5` into a real goal of zero,
 * which is a different and perfectly sayable thing to have asked for. Given words of
 * its own because the wire answers `-5` and `1e999` in the parser's voice.
 *
 * `.optional()` outermost, so no shared goal is a good answer rather than a blank
 * field being scolded.
 */
const targetField = z
	.number({ error: 'Say the shared goal as a number, or leave it empty for none.' })
	.nonnegative('A daily goal counts up from zero — there is nothing below it to aim for.')
	.pipe(targetWire)
	.optional();

/**
 * The two ids are `z.string()` on the wire because the SERVICE resolves them, so
 * `.min(1)` says the same refusal beside the control that answers it rather than a
 * round trip away. Piped, so nothing stacks the day the wire declares a `min` too.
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
 * CREATE's shared-metric fields, **not** `UpdateComparisonRequest`. Update is the
 * wire MERGE, the right shape to SEND and exactly the wrong one to type into: an
 * absent `name` means "leave the stored one alone", which is not what somebody who
 * just emptied the box is asking for.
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
 * Absent leaves the stored value and `null` CLEARS it, so an emptied box must send
 * `null` explicitly. This form shows every field at once, so what it shows is what
 * the comparison becomes.
 *
 * **`0` is never the eraser.** A goal of zero is a real thing to have set and a
 * different statement from having none, so only `undefined` becomes `null`.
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
 * Read out of the request's JSON Schema, because zod gives an array no `maxLength`
 * getter the way it gives a string one. `undefined` means no ceiling KNOWN, and
 * every reader must treat that as no ceiling rather than as zero.
 *
 * `unrepresentable: 'any'` and the `try` cover different throws and both are wanted:
 * the option turns an unrepresentable field into an empty `{}`, the `try` is the
 * floor for a cycle or a duplicate `$id`. At module scope either throw kills the
 * page rather than one field.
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
