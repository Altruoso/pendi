/**
 * Minutes typed into a number field, read strictly.
 *
 * `<input type="number">` constrains the SPINNER and nothing else: a field
 * marked `min="1"` happily holds `-30` and one marked `step="5"` happily holds
 * `30.5`, and both reach the API as typed. This is the rule those attributes
 * only look like.
 *
 * It REFUSES rather than repairs — a clamp or a round turns somebody's number
 * into a different number without telling them, the silent repair PRODUCT.md
 * forbids. Pure and Svelte-free so it can be tested directly.
 */

export type MinutesInput = { ok: true; minutes: number } | { ok: false; message: string };

/** What "too many minutes" means is a property of the FIELD, not of number
 *  parsing, so every caller brings its own bounds and its own copy. */
export type MinutesBounds = {
	min: number;
	max: number;
	tooSmall: string;
	tooBig: string;
	/** For a field where zero is inside the range but changes nothing. ABSENT
	 *  where zero is a real answer, and refusing it would take that answer away. */
	zero?: string;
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
	if (n === 0 && bounds.zero) return { ok: false, message: bounds.zero };
	if (n < bounds.min) return { ok: false, message: bounds.tooSmall };
	if (n > bounds.max) return { ok: false, message: bounds.tooBig };
	return { ok: true, minutes: n };
}

// The bounds live here rather than in the page so the page and the tests that
// pin them read one object — a copy in the test file would let the page's bounds
// change under a green suite.

/** Minutes a step may take out of one day. Mirrors
 *  `UpdateProjectStepRequest.dayBudgets`' own `.int().min(0).max(1440)`, and 0
 *  is a real answer there: it keeps the day clear of this step. */
export const DAY_BUDGET_MINUTES: MinutesBounds = {
	min: 0,
	max: 1440,
	tooSmall: 'Minutes cannot be negative. Zero keeps the day clear of this step.',
	tooBig: 'A day only holds 1440 minutes.'
};

/**
 * Minutes logged against a step, in one entry.
 *
 * SIGNED, because a negative delta is how a mis-log is corrected and no other
 * manual surface edits `loggedMin` — a positive-only field would leave the
 * assistant as the only way to undo a typo (AI.md).
 *
 * **Both bounds are this FIELD's policy, not the wire's.** `deltaMin` is a bare
 * optional number: unbounded, and it accepts 0. Refusing zero costs one thing —
 * `{ deltaMin: 0, note }` is a note-only annotation the assistant can write and
 * this field cannot — which will owe an affordance rather than a bound if
 * `project.log` ever gets a reader.
 */
export const LOG_MINUTES: MinutesBounds = {
	min: -1440,
	max: 1440,
	tooSmall: "That's more than a day taken back at once — do it in a few.",
	tooBig: "That's more than a day in one entry — log it in a few.",
	zero: 'Zero would leave it exactly as it is.'
};
