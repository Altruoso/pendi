/**
 * The "plan time together" fields, and the one place they become the wire shape.
 *
 * `ProposeMeetupRequest` is the contract and stays the contract — every rule this
 * form enforces is read out of it, so the manual form and `propose_meetup` can
 * only ever disagree about wording, never about what may be sent.
 *
 * Wording is exactly what this file adds. Bound straight to the wire schema, the
 * form answered a cleared date with "Invalid ISO date" and an empty title with
 * "Too small: expected string to have >=1 characters" — a surface whose original
 * bug was that clearing the date said NOTHING, replaced by one that says
 * something about the parser. The fields below are deliberately permissive; the
 * judging is {@link meetupRequestOf}, against the request itself.
 *
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts`
 * runs without SvelteKit's resolution.
 */
import { z } from 'zod';
import { ProposeMeetupRequest } from '@pendi/types';
import { cappedCopy, issuesFrom, type CopyMap, type FormResult } from '../form-copy.js';

/**
 * The modal's fields, named exactly after the request's own fields so an issue
 * the wire raises lands under the input that produced it with no translation.
 *
 * `friendUserId` comes from the route rather than from the person, so it is
 * seeded and never rendered. `durationMin` is `.optional()` rather than
 * defaulted because an emptied number input hands back `undefined`, and the
 * default that fills it is the WIRE's (90) — the same one the assistant's path
 * gets by omitting the field.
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
 * Wording for the refusals zod states as facts about its own checks. Keyed on
 * rules that live in `ProposeMeetupRequest`: delete a rule there and its
 * sentence here goes silent, which is why the two cannot drift into disagreeing
 * about what is allowed.
 *
 * The title's ceiling comes from `cappedCopy` rather than a sentence of its
 * own: it is the same "that is a little long" every other user-typed name in
 * this package gets, and the number in it is READ off `ProposeMeetupRequest`
 * instead of typed here, where it would sit unchanged the day the request's
 * ceiling moves. The duration's two bounds keep sentences of their own because the
 * number IS the words there ("Twelve hours") — a generic bound message could
 * not say that, and the field is a count of minutes rather than a length.
 */
const COPY: CopyMap = {
	'title:too_small': 'Say what the two of you will do.',
	...cappedCopy('title', ProposeMeetupRequest.shape.title, 'name'),
	'date:invalid_format': 'Pick a day for it.',
	'start:invalid_format': 'A start time, like 17:00.',
	'durationMin:too_small': 'Give it at least 15 minutes.',
	'durationMin:too_big': 'Twelve hours is the longest one of these can be.'
};

/** The invite these fields describe, unparsed. Trimmed the way every other
 *  user-typed name in this package is, so a title of nothing but spaces is
 *  empty rather than valid. */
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
