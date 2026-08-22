/**
 * Wire-schema refusals, addressed to the person instead of to the parser.
 *
 * Every authoring surface validates against the SAME schema the request is sent
 * as — one rule, no drift — and this is the single presentation layer over the
 * issues that raises, so two sibling surfaces cannot speak Pendi in one modal and
 * zod in the next. A sentence reaches a person by one of three routes:
 *
 *  • AFTER the parse — {@link formIssues} / {@link issuesFrom}, re-voicing what
 *    the wire schema raised through a per-form {@link CopyMap}.
 *  • INSIDE the schema — {@link capped} builds a field carrying its own
 *    sentence, so `safeParse` answers with the good wording and no lookup.
 *  • The house sentence for the RULE — `@pendi/types`' {@link formVoice}, which
 *    lives there because `@pendi/widgets` needs it too and cannot import from
 *    here (app-core depends on it). A `CopyMap` entry beats it, because a form
 *    knows which of two fields on ITS screen the rule landed on.
 *
 * PRESENTATION ONLY: every entry is keyed on a rule the wire schema declares, so
 * deleting the rule silences its sentence. The two can disagree about how a
 * refusal is said, never about what is allowed.
 *
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts`
 * runs without SvelteKit's resolution, so the callers import it relatively.
 */
import { z } from 'zod';
import { formVoice, tooLong } from '@pendi/types';

/** Re-exported so a form still asks this module, not `@pendi/types`, how a
 *  refusal is worded. */
export { tooLong };

/** One refusal, addressed to the form field that produced it. */
export type FormIssue = { path: (string | number)[]; message: string };

/** Per-field wording, keyed `<path>:<zod issue code>` — `'title:too_small'`. The
 *  path is the FORM's, after {@link PathRemap}, because an entry exists to be
 *  shown under one specific input. */
export type CopyMap = Record<string, string>;

/**
 * The wire schema's path for an issue, as the path of the form field that
 * produced it. Identity for a form whose fields are the wire's fields; the
 * cadence editor uses it to lift `recurrence.everyNDays` out of its union.
 */
export type PathRemap = (path: readonly PropertyKey[]) => (string | number)[];

export type FormResult<T> = { ok: true; request: T } | { ok: false; issues: FormIssue[] };

/** The shape of a zod issue, structurally, so this module pins no zod version's
 *  type exports. `expected` rides only on `invalid_type` and the two bounds only
 *  on `too_small`/`too_big`, where {@link formVoice} reads them. */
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
		if (blank(valueAt(candidate, issue.path))) return 'Fill this in.';
		// zod reports a fraction as a type error against `int`, so this branch is
		// `90.5` rather than a missing value, and "Fill this in." would be a lie.
		if (issue.expected === 'int') return 'Whole numbers only.';
		if (issue.expected === 'number') return "That isn't a number.";
	}
	// Last, so a form's own entry above wins, and `issue.message` still stands for
	// a rule nobody has worded.
	return formVoice(issue) ?? issue.message;
}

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

/** Empty when the payload is safe to send. */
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

/**
 * A ceiling only where the wire declares one, and never a number typed twice:
 * `maxLength` is `null` on a string with no `.max()`, and the number is READ off
 * the request schema rather than written here or at a call site, so a field
 * cannot come to disagree with the server that enforces it.
 *
 * `thing` is the word the sentence calls the field ("name", "unit").
 */
export const capped = (s: z.ZodString, wire: z.ZodString, thing: string) => {
	const max = wire.maxLength;
	return max === null ? s : s.max(max, tooLong(thing, max));
};

/**
 * {@link capped}'s sentence for a form that validates the wire shape directly —
 * the `too_big` entry of a {@link CopyMap}, the ceiling still read off the schema
 * rather than typed into the copy. An EMPTY object where the wire declares none
 * is the honest answer: no `.max()` raises no `too_big`, so an entry for one
 * would be copy for a refusal that cannot happen.
 *
 * `field` is the FORM's path for the input; `thing` is the word for it.
 */
export const cappedCopy = (field: string, wire: z.ZodString, thing: string): CopyMap => {
	const max = wire.maxLength;
	return max === null ? {} : { [`${field}:too_big`]: tooLong(thing, max) };
};
