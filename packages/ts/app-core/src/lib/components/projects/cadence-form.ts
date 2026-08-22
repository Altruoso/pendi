/**
 * The cadence editor's fields, and the one place they become the wire shape.
 * `ProjectCadenceRecurrence` is a discriminated union and a form binds a FLAT
 * record, so the arms sit side by side here and are assembled on submit — the
 * `hangout-form.svelte` pattern. Every constraint is read out of
 * `CreateProjectCadenceRequest` rather than restated.
 *
 * Dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts` runs
 * without SvelteKit's resolution.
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

export type CadenceShape = ProjectCadenceRecurrence['kind'];

/**
 * Deliberately permissive: a flat schema validates all its fields at once, so
 * per-arm bounds HERE would refuse a form over a number two arms from the one on
 * screen. {@link cadenceIssues} applies the real ones.
 *
 * Each field is named EXACTLY after the union field it becomes, which is what lets
 * an issue the union raises be shown against the input that produced it.
 */
const CadenceFields = z.object({
	title: z.string().default(''),
	shape: z.enum(['volume', 'weekdays', 'interval']).default('volume'),
	minutesPerPeriod: z.number().optional(),
	periodDays: z.number().optional(),
	/** Plain day codes: `WeekdayPicker` speaks strings, and the `Weekday` enum is
	 *  applied by the union parse along with every other rule. */
	days: z.array(z.string()).default([]),
	minutesPerOccurrence: z.number().optional(),
	everyNDays: z.number().optional(),
	from: z.string().optional(),
	to: z.string().optional()
});
export type CadenceFormData = z.infer<typeof CadenceFields>;

/** Every numeric BOUND is worded once in `@pendi/types`' `form-voice.ts`, beside
 *  the rule that raises it. What stays here is the EMPTY case, which is a question
 *  this form asks rather than a bound. */
const COPY: CopyMap = {
	'title:too_small': 'Give it a name.',
	'days:too_small': 'Pick at least one day.'
};

/** `projectId` is a route prop rather than a field, so validation needs a stand-in
 *  to satisfy the create shape. The real id is supplied at save. */
const PROJECT_ID_STANDIN = 'project';

/** Invalid input included, because the caller parses: the form's validation and
 *  the save both come through here, so what is checked is what is sent. */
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
			// A fourth arm on the union fails to compile here rather than becoming an
			// unreachable option in the picker.
			const unhandled: never = d.shape;
			return unhandled;
		}
	}
}

export function createRequestOf(d: CadenceFormData, projectId: string): unknown {
	return {
		projectId,
		title: d.title.trim(),
		recurrence: recurrenceOf(d),
		...(d.from ? { from: d.from } : {}),
		...(d.to ? { to: d.to } : {})
	};
}

/** The update is a MERGE, so an omitted key keeps the stored date and an explicit
 *  `null` is what clears one — omitted where there was nothing to erase. */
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
 * Every problem the wire contract sees in these fields, addressed to the input that
 * produced it. Empty when the form is safe to send.
 *
 * `cadenceWindowOk` is checked separately because it cannot live on the schema: a
 * refinement there makes the `.omit()`/`.partial()` derivations throw at import.
 */
export function cadenceIssues(d: CadenceFormData): CadenceIssue[] {
	const candidate = createRequestOf(d, PROJECT_ID_STANDIN);
	const out = formIssues(CreateProjectCadenceRequest, candidate, COPY, (path) => {
		// The flat names ARE the union's names, so dropping the container segment is
		// the whole translation.
		const inner = path[0] === 'recurrence' ? path.slice(1) : path;
		// The weekday picker is ONE control: there is no per-day input to hang
		// `days.0` on, and an issue addressed to a field that does not exist is a form
		// that refuses to submit while showing nothing.
		const flat = inner[0] === 'days' ? ['days'] : inner;
		return flat.map((p) => (typeof p === 'symbol' ? String(p) : p));
	});
	if (!cadenceWindowOk(d)) {
		out.push({ path: ['to'], message: 'The stop date comes before the start.' });
	}
	return out;
}

export const CadenceForm = CadenceFields.superRefine((d, ctx) => {
	for (const issue of cadenceIssues(d)) {
		ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
	}
});

/** Fields seeded from an existing row, or the add-form's defaults. Volume is
 *  preselected on purpose — a discriminated union has no first-arm default, so
 *  leaving the choice unmade would make it by omission. */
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

/** The editor calls these rather than assembling a payload of its own, so what
 *  crosses the network is the same object {@link cadenceIssues} judged — which
 *  makes a failure here a bug rather than a user error. */
export function parseCreateRequest(d: CadenceFormData, projectId: string) {
	return CreateProjectCadenceRequest.safeParse(createRequestOf(d, projectId));
}

export function parseUpdateRequest(
	d: CadenceFormData,
	stored: Pick<ProjectCadence, 'from' | 'to'>
) {
	return UpdateProjectCadenceRequest.safeParse(updateRequestOf(d, stored));
}
