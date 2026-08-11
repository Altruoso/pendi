/**
 * Wire-schema refusals, addressed to the person instead of to the parser.
 *
 * Every authoring surface in this package validates against the SAME schema the
 * request is sent as. That is the point — one rule, no drift — and what it costs
 * is wording: zod describes its own checks ("Too small: expected string to have
 * >=1 characters", "Invalid ISO date", "Invalid URL"), and a form that repeats
 * that verbatim is a form talking about its own parser.
 *
 * So this is the one presentation layer over those issues, shared by every form
 * that needs it, so two sibling surfaces cannot end up speaking Pendi in one
 * modal and zod in the next.
 *
 * PRESENTATION ONLY. Each entry is keyed on a rule that lives in the wire
 * schema, so deleting the rule silences its sentence: the two can disagree about
 * how a refusal is said, never about what is allowed. Nothing here decides
 * anything.
 *
 * This is not a substitute for the app-wide default wording — bounds that read
 * fine in zod's own words keep them. It is for the fields where one specific
 * sentence beats any general one.
 *
 * ── Two ways in, deliberately one module ────────────────────────────────────
 *
 * A sentence reaches a person by one of two routes, and this file owns both:
 *
 *  • AFTER the parse — {@link formIssues} / {@link issuesFrom} re-voice the
 *    issues a wire schema raised, keyed by {@link CopyMap}. Used where the form
 *    validates the wire shape as-is (the meetup, reader and cadence surfaces).
 *  • INSIDE the schema — {@link capped} builds a field that carries its own
 *    sentence, so `safeParse` returns the good wording with no lookup at all.
 *    Used where the form composes its own schema and pipes into the wire's
 *    (the comparison, exam, committed-time and Life-tab surfaces).
 *
 * They were written apart, by surfaces that never met, and it cost exactly what
 * splitting a voice across two files costs: the same refusal ended up with two
 * sentences, and the route that had no `capped` to reach for typed its ceiling
 * into the copy by hand — "120 characters at most" beside "80 characters at
 * most", neither of them read off the schema that enforces it. {@link tooLong}
 * is the one sentence now, and {@link cappedCopy} is how the after-the-parse
 * route gets it with the number still read off the wire.
 *
 * So: one module, whichever route a field takes. Somebody asking "how do we
 * word a refusal" finds every answer in one place, which is the whole reason
 * the two halves are not two files.
 *
 * ── And a third route, under both ───────────────────────────────────────────
 *
 * Neither of the two above scales to a bound nobody thought to word. `say()`
 * used to hand back `issue.message` for any rule with no entry, which is how
 * "Too small: expected number to be >=1" reached somebody who typed `-3` into
 * "Every (days)". `@pendi/types`' {@link formVoice} is the fallback now: one
 * sentence per RULE, kept beside the rule, read by this package AND by
 * `@pendi/widgets` (which cannot import from here — app-core depends on it).
 *
 * A per-form {@link CopyMap} entry still wins, because a form that has written
 * one has said something the shared sentence cannot: it knows which of two
 * fields on ITS screen the rule landed on. The house sentence is what a form
 * gets for free by not writing one.
 *
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts`
 * runs without SvelteKit's resolution, so the callers import it relatively. The
 * issue half stays structurally typed (see {@link Issue}) even though the schema
 * half must name `z.ZodString` — a helper that BUILDS a schema has no way not to.
 */
import { z } from 'zod';
import { formVoice, tooLong } from '@pendi/types';

/**
 * The shared sentence for a length ceiling, re-exported so this module stays
 * the one place a form asks "how do we word a refusal". It LIVES in
 * `@pendi/types` because `@pendi/widgets` needs it too and cannot import from
 * here; nothing about which callers use it has changed.
 */
export { tooLong };

/** One refusal, addressed to the form field that produced it. */
export type FormIssue = { path: (string | number)[]; message: string };

/**
 * Per-field wording, keyed `<path>:<zod issue code>` — `'title:too_small'`.
 * The path is the FORM's path (after {@link PathRemap}), because the point of
 * an entry is to be shown under one specific input.
 */
export type CopyMap = Record<string, string>;

/**
 * The wire schema's path for an issue, as the path of the form field that
 * produced it. Identity for a form whose fields are the wire's fields; the
 * cadence editor uses it to lift `recurrence.everyNDays` out of its union.
 */
export type PathRemap = (path: readonly PropertyKey[]) => (string | number)[];

/** A checked payload, or every reason it was refused. */
export type FormResult<T> = { ok: true; request: T } | { ok: false; issues: FormIssue[] };

/** The shape of a zod issue, structurally — so this module does not pin a zod
 *  version's type exports. `expected` rides only on `invalid_type`, and the two
 *  bounds only on `too_small`/`too_big`, where {@link formVoice} reads them. */
type Issue = {
	code: string;
	path: readonly PropertyKey[];
	message: string;
	expected?: string;
	minimum?: number | bigint;
	maximum?: number | bigint;
};

type Parsable = {
	safeParse(value: unknown): { success: boolean; error?: { issues: readonly Issue[] } };
};

const plain = (path: readonly PropertyKey[]): (string | number)[] =>
	path.map((p) => (typeof p === 'symbol' ? String(p) : p));

const identity: PathRemap = plain;

/** The candidate's value at an issue's path, for telling an EMPTY field from a
 *  wrong one — zod reports both as `invalid_type` and the sentences differ. */
function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
	let cur: unknown = root;
	for (const key of path) {
		if (cur == null || typeof cur !== 'object') return undefined;
		cur = (cur as Record<PropertyKey, unknown>)[key];
	}
	return cur;
}

const blank = (v: unknown) => v == null || (typeof v === 'string' && v.trim() === '');

function say(issue: Issue, candidate: unknown, copy: CopyMap, path: (string | number)[]): string {
	const keyed = copy[`${path.join('.')}:${issue.code}`];
	if (keyed) return keyed;
	if (issue.code === 'invalid_type') {
		// An empty field, not a wrong one: "expected number, received undefined"
		// is the parser talking about itself.
		if (blank(valueAt(candidate, issue.path))) return 'Fill this in.';
		// zod reports a fraction as a type error against `int`, so this branch is
		// `90.5`, not a missing value — and "Fill this in." would be a lie.
		if (issue.expected === 'int') return 'Whole numbers only.';
		if (issue.expected === 'number') return "That isn't a number.";
	}
	// The house sentence for the RULE, keyed on the WIRE path rather than the
	// form's: `formVoice` lives with the schemas, so what it knows is which field
	// of which shape declared the bound — `recurrence.minutesPerPeriod`, not the
	// flat input this form happens to show it in. Last, so a form that wrote its
	// own entry above keeps it, and `issue.message` still stands for a rule
	// nobody has worded.
	return formVoice(issue) ?? issue.message;
}

/** Issues already pulled off a `safeParse` failure, re-voiced. */
export function issuesFrom(
	issues: readonly Issue[],
	candidate: unknown,
	copy: CopyMap,
	remap: PathRemap = identity
): FormIssue[] {
	return issues.map((issue) => {
		const path = remap(issue.path);
		return { path, message: say(issue, candidate, copy, path) };
	});
}

/**
 * Every problem a wire schema sees in a candidate payload, re-voiced. Empty when
 * the payload is safe to send.
 */
export function formIssues(
	schema: Parsable,
	candidate: unknown,
	copy: CopyMap,
	remap?: PathRemap
): FormIssue[] {
	const parsed = schema.safeParse(candidate);
	if (parsed.success || !parsed.error) return [];
	return issuesFrom(parsed.error.issues, candidate, copy, remap);
}

// ── Sentences written INTO the schema ────────────────────────────────────────
// The other route in. A field built by `capped` needs no `CopyMap` entry,
// because the wording travels on the check itself.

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

/**
 * {@link capped}'s sentence for a form that validates the wire shape directly —
 * the `too_big` entry of a {@link CopyMap}, with the ceiling still read off the
 * schema rather than typed into the copy.
 *
 * The two routes cannot state a length limit differently once both go through
 * here, and neither can hold a stale number: a form that spreads this in says
 * what the wire says, or says nothing. Spreading an EMPTY object where the wire
 * declares no ceiling is the honest answer — no `.max()` means no `too_big`
 * issue to voice, so an entry for one would be copy for a refusal that cannot
 * happen.
 *
 * `field` is the FORM's path for the input (the same key a hand-written entry
 * would use); `thing` is the word the sentence calls it.
 */
export const cappedCopy = (field: string, wire: z.ZodString, thing: string): CopyMap => {
	const max = wire.maxLength;
	return max === null ? {} : { [`${field}:too_big`]: tooLong(thing, max) };
};
