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
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts`
 * runs without SvelteKit's resolution, so the callers import it relatively.
 */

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
 *  version's type exports. `expected` rides only on `invalid_type`. */
type Issue = {
	code: string;
	path: readonly PropertyKey[];
	message: string;
	expected?: string;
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
	return issue.message;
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
