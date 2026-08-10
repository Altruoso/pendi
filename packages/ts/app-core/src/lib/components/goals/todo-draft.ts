/**
 * Turning the plate's one-line quick capture into a `CreateTodoRequest`.
 *
 * The plate is a composer, not a modal form, and it stays one — a `superForm`
 * harness around a single text input and a disclosure would be scaffolding
 * around a rule this file states in nine lines. What it is NOT allowed to keep
 * doing is what it did: with the bell open and no time picked, it built the
 * request without `remindAt`, created the to-do, and cleared the row as though
 * everything asked for had happened. Someone who opened the bell walks away
 * believing a reminder exists. Nothing tells them otherwise, and the to-do that
 * lands looks exactly like one they never wanted a reminder on.
 *
 * So the answer is a result, never a partially-honoured request: either the
 * whole of what was asked for, or a sentence saying which part is missing.
 */
import { CreateTodoRequest } from '@pendi/types';

/** The composer's fields, flat. `remindOpen` is the bell. */
export type TodoDraft = {
	title: string;
	remindOpen: boolean;
	/** The `datetime-local` value — local wall time, `YYYY-MM-DDTHH:mm`. */
	remindAt: string;
	remindEmail: boolean;
};

/** Which control the refusal is about, so the row can mark that one invalid
 *  instead of reddening whichever field the reader happens to be in. */
export type TodoDraftField = 'title' | 'remindAt';

export type TodoDraftResult =
	| { ok: true; request: CreateTodoRequest; scheduled: boolean }
	| { ok: false; field: TodoDraftField; message: string };

/** The local wall time as an instant, or `null` when there isn't one to read. */
function remindInstant(local: string): string | null {
	if (!local) return null;
	const at = new Date(local);
	return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * What to send, or what to say instead.
 *
 * The assembled request is parsed with `CreateTodoRequest` itself — the schema
 * the API validates against — so the two cannot drift into disagreeing about
 * what a valid to-do is.
 */
export function todoRequest(d: TodoDraft): TodoDraftResult {
	const title = d.title.trim();
	if (!title) {
		return { ok: false, field: 'title', message: 'Write what’s on your plate first.' };
	}

	const req: CreateTodoRequest = { title, emailReminder: false };
	if (d.remindOpen) {
		const at = remindInstant(d.remindAt);
		// The bell is open, so a reminder is part of what was asked for. Refusing
		// the whole add is the point: creating the to-do and quietly leaving the
		// reminder off is the failure this function exists to stop.
		if (!at) {
			return {
				ok: false,
				field: 'remindAt',
				message: 'Pick a time to be reminded — or close the bell to add this without one.'
			};
		}
		req.remindAt = at;
		// The day it is due, from the LOCAL string rather than the instant: the
		// person picked a wall-clock day, and `toISOString().slice(0, 10)` is a
		// different day for anyone west of UTC in the evening.
		req.deadline = d.remindAt.slice(0, 10);
		req.emailReminder = d.remindEmail;
	}

	const parsed = CreateTodoRequest.safeParse(req);
	if (!parsed.success) {
		return {
			ok: false,
			field: 'title',
			message: 'That didn’t come through — have another look at what you typed.'
		};
	}
	return { ok: true, request: parsed.data, scheduled: d.remindOpen };
}
