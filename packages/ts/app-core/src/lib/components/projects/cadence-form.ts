/**
 * The cadence editor's fields, and the one place they become the wire shape.
 *
 * `ProjectCadenceRecurrence` is a discriminated union, and a form binds a FLAT
 * record, so the three arms' fields sit side by side here and are assembled on
 * submit — the `hangout-form.svelte` pattern.
 *
 * What matters more than the assembly is where the RULES live. Every constraint
 * this form enforces is read out of `CreateProjectCadenceRequest` at validation
 * time, including the volume-fits-period refinement that the editor used to
 * re-implement by hand. Two copies of one rule are free to disagree, and these
 * two did: the hand-rolled copy caught a fortnight overfilled but waved through
 * `everyNDays: -3` and `periodDays: 400`, which the schema has always refused.
 *
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): the assembly is
 * the part worth testing, and `vitest.config.ts` runs without SvelteKit's
 * resolution.
 */
import { z } from 'zod';
import {
	cadenceWindowOk,
	CreateProjectCadenceRequest,
	UpdateProjectCadenceRequest,
	type ProjectCadence,
	type ProjectCadenceRecurrence
} from '@pendi/types';
import { formIssues, type CopyMap, type FormIssue } from '../../form-copy.js';

/** The union's own discriminant, as a picker value. */
export type CadenceShape = ProjectCadenceRecurrence['kind'];

/**
 * The editor's fields.
 *
 * Deliberately permissive: every real bound lives on the wire schema and is
 * applied by {@link cadenceIssues}. A flat schema validates all its fields at
 * once, so per-arm bounds HERE would refuse a form on a number sitting in a
 * field the person cannot see (type `-3` into "Every (days)", switch to "so
 * much time, whenever it suits", and the submit button dies with the complaint
 * two arms away). Checking the assembled union instead means only the arm on
 * screen is ever judged.
 *
 * Each field is named EXACTLY after the union field it becomes. That is not
 * cosmetic: it is what lets an issue the union raises be shown against the
 * input that produced it, by dropping one path segment and nothing else.
 */
const CadenceFields = z.object({
	title: z.string().default(''),
	shape: z.enum(['volume', 'weekdays', 'interval']).default('volume'),
	minutesPerPeriod: z.number().optional(),
	periodDays: z.number().optional(),
	/** Plain day codes — `WeekdayPicker` speaks strings, and the `Weekday` enum
	 *  is applied by the union parse along with every other rule. */
	days: z.array(z.string()).default([]),
	minutesPerOccurrence: z.number().optional(),
	everyNDays: z.number().optional(),
	from: z.string().optional(),
	to: z.string().optional()
});
export type CadenceFormData = z.infer<typeof CadenceFields>;

/**
 * Wording for the refusals whose zod default describes the parser rather than
 * the person ("Too small: expected string to have >=1 characters"). The layer
 * that applies it is shared — `form-copy.ts` — so this form and its siblings
 * cannot end up voicing the same kind of refusal two different ways.
 *
 * What is NOT covered here, stated plainly rather than left to be discovered:
 * the four numeric bounds on the recurrence arms (`minutesPerPeriod` 5–175200,
 * `periodDays` 1–365, `minutesPerOccurrence` 5–1440, `everyNDays` 1–365) and
 * `title`'s 160-character ceiling still answer in zod's own words, because
 * `say()` returns `issue.message` for any code it has no entry for. Every one of
 * them is reachable by typing — these are plain number inputs with no clamp — so
 * "Too big: expected number to be <=175200" is a sentence a person can actually
 * meet here.
 *
 * That is a gap, not a policy. The sibling surfaces that compose their own
 * schema (`exam-plan-payload`, `time-slice-payload`, `comparison-forms`) all
 * write a sentence for every bound a person can reach, and this form should
 * read the same way; it cannot borrow theirs, because a bound message and a
 * `CopyMap` entry are two different mechanisms, which is the shared vocabulary
 * a foundation pass owes both. `title`'s ceiling could take `cappedCopy` today —
 * it is left with the others so the four numbers and the one length are fixed as
 * one voice rather than one of five moving on its own.
 */
const COPY: CopyMap = {
	'title:too_small': 'Give it a name.',
	'days:too_small': 'Pick at least one day.'
};

/**
 * `projectId` is a route prop rather than a field, so validation needs a stand-in
 * to satisfy the create shape while the FIELDS are checked against it. The real
 * id is supplied at save.
 */
const PROJECT_ID_STANDIN = 'project';

/**
 * The flat fields as the wire union.
 *
 * Returns whatever the fields hold — invalid input included — because the
 * caller parses. Used by the form's own validation AND by the save, so what is
 * checked is exactly what is sent.
 */
export function recurrenceOf(d: CadenceFormData): unknown {
	switch (d.shape) {
		case 'volume':
			return { kind: 'volume', minutesPerPeriod: d.minutesPerPeriod, periodDays: d.periodDays };
		case 'weekdays':
			return { kind: 'weekdays', days: d.days, minutesPerOccurrence: d.minutesPerOccurrence };
		case 'interval':
			return {
				kind: 'interval',
				everyNDays: d.everyNDays,
				minutesPerOccurrence: d.minutesPerOccurrence
			};
		default: {
			// A fourth arm on the union fails to compile here rather than quietly
			// becoming an unreachable option in the picker.
			const unhandled: never = d.shape;
			return unhandled;
		}
	}
}

/** The create payload these fields describe, unparsed. */
export function createRequestOf(d: CadenceFormData, projectId: string): unknown {
	return {
		projectId,
		title: d.title.trim(),
		recurrence: recurrenceOf(d),
		...(d.from ? { from: d.from } : {}),
		...(d.to ? { to: d.to } : {})
	};
}

/**
 * The update payload these fields describe, unparsed.
 *
 * An EXISTING window clears with an explicit `null`: the update is a merge, so
 * an omitted key keeps the stored date. `null` only where a date was stored and
 * has been removed; omitted when there was nothing there to erase.
 */
export function updateRequestOf(
	d: CadenceFormData,
	stored: Pick<ProjectCadence, 'from' | 'to'>
): unknown {
	return {
		title: d.title.trim(),
		recurrence: recurrenceOf(d),
		...(d.from ? { from: d.from } : stored.from ? { from: null } : {}),
		...(d.to ? { to: d.to } : stored.to ? { to: null } : {})
	};
}

export type CadenceIssue = FormIssue;

/**
 * Every problem the wire contract sees in these fields, addressed to the input
 * that produced it. Empty when the form is safe to send.
 *
 * `cadenceWindowOk` is checked separately because it cannot live on the schema:
 * a refinement there would make the `.omit()`/`.partial()` derivations below it
 * throw at import. Its own doc comment says callers must apply it, and this is
 * that caller.
 */
export function cadenceIssues(d: CadenceFormData): CadenceIssue[] {
	const candidate = createRequestOf(d, PROJECT_ID_STANDIN);
	const out = formIssues(CreateProjectCadenceRequest, candidate, COPY, (path) => {
		// `recurrence.minutesPerPeriod` is the field this form calls
		// `minutesPerPeriod` — the flat names ARE the union's names, so dropping
		// the container segment is the whole translation.
		const inner = path[0] === 'recurrence' ? path.slice(1) : path;
		// The weekday picker is ONE control, so an issue about one code inside it
		// belongs to the control: there is no per-day input to hang `days.0` on,
		// and an issue addressed to a field that does not exist is a form that
		// refuses to submit while showing nothing.
		const flat = inner[0] === 'days' ? ['days'] : inner;
		return flat.map((p) => (typeof p === 'symbol' ? String(p) : p));
	});
	if (!cadenceWindowOk(d)) {
		out.push({ path: ['to'], message: 'The stop date comes before the start.' });
	}
	return out;
}

/** The editor's schema: the fields, judged by the wire contract. */
export const CadenceForm = CadenceFields.superRefine((d, ctx) => {
	for (const issue of cadenceIssues(d)) {
		ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
	}
});

/** Fields seeded from an existing row, or the add-form's defaults.
 *
 *  Volume is preselected on purpose: a volume across a period with the days
 *  left open beat a weekday-pinned schedule in the largest field test in the
 *  canon, and a discriminated union has no first-arm default, so leaving the
 *  choice unmade would make it by omission (`ProjectCadenceRecurrence`). */
export function seedFrom(cadence: ProjectCadence | null): CadenceFormData {
	const r = cadence?.recurrence;
	return {
		title: cadence?.title ?? '',
		shape: r?.kind ?? 'volume',
		minutesPerPeriod: r?.kind === 'volume' ? r.minutesPerPeriod : 120,
		periodDays: r?.kind === 'volume' ? r.periodDays : 14,
		days: r?.kind === 'weekdays' ? [...r.days] : ['MO'],
		minutesPerOccurrence:
			r?.kind === 'weekdays' || r?.kind === 'interval' ? r.minutesPerOccurrence : 45,
		everyNDays: r?.kind === 'interval' ? r.everyNDays : 3,
		from: cadence?.from,
		to: cadence?.to
	};
}

/**
 * The request to send, parsed by the wire schema.
 *
 * The editor calls these rather than assembling a payload of its own, so what
 * crosses the network is the same object {@link cadenceIssues} judged. A
 * failure here is a bug, not a user error — the form refused every reachable
 * one already — and the caller says so instead of posting anyway.
 */
export function parseCreateRequest(d: CadenceFormData, projectId: string) {
	return CreateProjectCadenceRequest.safeParse(createRequestOf(d, projectId));
}

export function parseUpdateRequest(
	d: CadenceFormData,
	stored: Pick<ProjectCadence, 'from' | 'to'>
) {
	return UpdateProjectCadenceRequest.safeParse(updateRequestOf(d, stored));
}
