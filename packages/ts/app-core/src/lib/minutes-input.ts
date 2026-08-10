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
	/** Shown for `0`, on a field where zero is inside the range but changes
	 *  nothing. Absent where zero is a real answer — a day budget of 0 is a rest
	 *  day for that step, and refusing it would take the answer away. */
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

// ── The two fields on the projects page that take minutes by hand ────────────
// They live here rather than in the page so the bounds and the tests that pin
// them read the same object — a copy in the test file would let the page's
// bounds change under a green suite.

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
 * SIGNED, because a negative delta is how this product corrects a mis-log:
 * `LogProjectStepRequest.deltaMin` is a bare signed number, `log_project_step`
 * documents it ("Corrections are negative deltas"), and the engine applies it as
 * one (`Math.max(0, step.loggedMin + deltaMin)`). No other manual surface edits
 * `loggedMin` — the timeline, the board and the step editor only show it — so a
 * positive-only field here would leave the assistant as the only way to undo a
 * typo, which is exactly the capability-behind-the-LLM that AI.md forbids.
 *
 * Both bounds below are this FIELD's policy, not the wire's. `deltaMin` is a
 * bare optional number: it is unbounded, and it accepts 0 — the schema's
 * `.refine()` tests `deltaMin != null`, and `0 != null`, so it refuses ABSENCE
 * and says nothing at all about zero. Neither rule here is read out of the
 * contract the way the day budget's are, and both cost the same thing: a person
 * can still do it, in a couple of entries, while the assistant does it in one.
 *
 * - ±1440 caps one entry at a day. An imported total or a two-day retreat has
 *   to be split; the refusal says so.
 * - Zero is refused because on this screen it does nothing: the engine adds it
 *   to `loggedMin` and nothing moves, so a Log button that fires and closes with
 *   no visible change would be the silent nothing this field was fixed to stop
 *   being. It is not free — the server appends a log entry for a zero delta, so
 *   `{ deltaMin: 0, note }` is a note-only annotation the assistant can write
 *   and this field cannot. Nothing renders `project.log` in the manual UI today,
 *   and no manual path ever wrote a note without minutes, so this takes no
 *   capability away; if that log ever gets a reader, this refusal owes it an
 *   affordance rather than a bound.
 *
 * If either rule is right, it belongs on the DTO, where both paths would read
 * it instead of one of them inventing it.
 */
export const LOG_MINUTES: MinutesBounds = {
	min: -1440,
	max: 1440,
	tooSmall: "That's more than a day taken back at once — do it in a few.",
	tooBig: "That's more than a day in one entry — log it in a few.",
	zero: 'Zero would leave it exactly as it is.'
};
