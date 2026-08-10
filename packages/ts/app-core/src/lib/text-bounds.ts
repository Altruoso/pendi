import { z } from 'zod';

/**
 * How a length ceiling on a free-text field is SAID to a person — in one place,
 * for every form that has one.
 *
 * There is deliberately no `maxlength` on the inputs these bound. A hard stop is
 * not feedback: while typing, the character that never appears is an absence —
 * nothing on screen, nothing announced — and on a paste it is silent truncation,
 * the machine keeping the characters that fit and discarding the rest without a
 * word. Accepting the whole paste and saying it is a little long leaves the
 * words intact and lets the PERSON choose which of them matter, which is what
 * "surface, never silently repair" means for a text box.
 *
 * Shared rather than per-form because three forms arrived at this same sentence
 * independently — a comparison's name and unit, an exam's name, and the name on
 * a split of committed time. One sentence in one place is the difference between
 * softening the wording once and finding the other two next year.
 */
export const tooLong = (thing: string, max: number) =>
	`That ${thing} is a little long — ${max} characters or fewer.`;

/**
 * A ceiling only where the wire declares one, and never a number typed twice.
 *
 * `maxLength` is `null` on a string with no `.max()`, and the number is written
 * neither here nor at any call site — it is READ off the request schema — so a
 * field cannot come to disagree with the server that enforces it. A request that
 * one day drops its ceiling drops this field's with it rather than leaving a
 * stale number behind, and one that CHANGES its ceiling changes the sentence
 * with it.
 *
 * `thing` is the word the sentence uses for the field ("name", "unit"), so the
 * message names what is too long rather than making the reader work out which
 * box it came from.
 */
export const capped = (s: z.ZodString, wire: z.ZodString, thing: string) => {
	const max = wire.maxLength;
	return max === null ? s : s.max(max, tooLong(thing, max));
};
