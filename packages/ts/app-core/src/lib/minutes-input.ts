/**
 * Minutes typed into a number field, read strictly.
 *
 * `<input type="number">` constrains the SPINNER and nothing else: `min`,
 * `max` and `step` in the markup are a hint to the arrows, not a rule about
 * what can be typed or pasted. So a field marked `min="1"` happily holds `-30`,
 * and one marked `step="5"` happily holds `30.5`, and both reach the API as
 * typed. This is the rule those attributes only look like.
 *
 * It REFUSES rather than repairs. A clamp (`Math.min(1440, Math.max(0, n))`) or
 * a round (`Math.round(n)`) turns somebody's number into a different number
 * without telling them, which is the silent repair PRODUCT.md forbids — and
 * both were in the projects page before this existed.
 *
 * Pure and Svelte-free so it can be tested directly.
 */

export type MinutesInput = { ok: true; minutes: number } | { ok: false; message: string };

/** Copy for the two bounds, supplied by the caller: what "too many minutes"
 *  means is a property of the field, not of number parsing. */
export type MinutesBounds = {
	min: number;
	max: number;
	/** Shown when the number is below `min`. */
	tooSmall: string;
	/** Shown when the number is above `max`. */
	tooBig: string;
};

export function parseMinutes(
	raw: string | number | null | undefined,
	bounds: MinutesBounds
): MinutesInput {
	const text = typeof raw === 'number' ? String(raw) : (raw ?? '').trim();
	if (!text) return { ok: false, message: 'Enter a number of minutes.' };

	// `Number('')` is 0 and `Number(' 12 ')` is 12, which is why the empty case
	// is settled above and the text is trimmed before it gets here.
	const n = Number(text);
	if (!Number.isFinite(n)) return { ok: false, message: "That isn't a number of minutes." };
	if (!Number.isInteger(n)) return { ok: false, message: 'Whole minutes only.' };
	if (n < bounds.min) return { ok: false, message: bounds.tooSmall };
	if (n > bounds.max) return { ok: false, message: bounds.tooBig };
	return { ok: true, minutes: n };
}
