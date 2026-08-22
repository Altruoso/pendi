/**
 * The "plan time together" fields, and the one place they become the wire shape.
 *
 * `ProposeMeetupRequest` is the contract: every rule this form enforces is read
 * out of it, so the manual form and `propose_meetup` can only ever disagree about
 * wording, never about what may be sent. Wording is what this file adds — the
 * fields below are deliberately permissive, and the judging is
 * {@link meetupRequestOf}, against the request itself.
 *
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts`
 * runs without SvelteKit's resolution.
 */
import { z } from 'zod';
import { ProposeMeetupRequest } from '@pendi/types';
import { cappedCopy, issuesFrom, type CopyMap, type FormResult } from '../form-copy.js';

/**
 * Named exactly after the request's own fields, so an issue the wire raises lands
 * under the input that produced it with no translation. `friendUserId` comes from
 * the route rather than from the person, so it is seeded and never rendered.
 * `durationMin` is `.optional()` rather than defaulted because an emptied number
 * input hands back `undefined`, and the default that fills it is the WIRE's —
 * the same one the assistant's path gets by omitting the field.
 */
const MeetupFields = z.object({
	friendUserId: z.string().default(''),
	date: z.string().default(''),
	start: z.string().default(''),
	durationMin: z.number().optional(),
	title: z.string().default('')
});
export type MeetupFormData = z.infer<typeof MeetupFields>;

/**
 * Wording for the refusals zod states as facts about its own checks, keyed on
 * rules that live in `ProposeMeetupRequest`: delete a rule there and its sentence
 * here goes silent. The title's ceiling comes from `cappedCopy`, so the number in
 * it is READ off the request rather than typed here where it would outlive a
 * change; the duration's two bounds keep sentences of their own because the
 * number IS the words there ("Twelve hours").
 */
const COPY: CopyMap = {
	'title:too_small': 'Say what the two of you will do.',
	...cappedCopy('title', ProposeMeetupRequest.shape.title, 'name'),
	'date:invalid_format': 'Pick a day for it.',
	'start:invalid_format': 'A start time, like 17:00.',
	'durationMin:too_small': 'Give it at least 15 minutes.',
	'durationMin:too_big': 'Twelve hours is the longest one of these can be.'
};

/** The invite these fields describe, unparsed. Trimmed so a title of nothing but
 *  spaces is empty rather than valid. */
function requestOf(d: MeetupFormData): unknown {
	return {
		friendUserId: d.friendUserId,
		date: d.date,
		start: d.start,
		durationMin: d.durationMin,
		title: d.title.trim()
	};
}

/** The invite to send, or every reason it was refused — said to the person. */
export function meetupRequestOf(d: MeetupFormData): FormResult<ProposeMeetupRequest> {
	const candidate = requestOf(d);
	const parsed = ProposeMeetupRequest.safeParse(candidate);
	if (parsed.success) return { ok: true, request: parsed.data };
	return { ok: false, issues: issuesFrom(parsed.error.issues, candidate, COPY) };
}

/** The modal's schema: the fields, judged by the wire contract. */
export const MeetupForm = MeetupFields.superRefine((d, ctx) => {
	const checked = meetupRequestOf(d);
	if (checked.ok) return;
	for (const issue of checked.issues) {
		ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
	}
});
