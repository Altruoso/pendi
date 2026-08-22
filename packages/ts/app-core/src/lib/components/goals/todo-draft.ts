/**
 * Turning the plate's one-line quick capture into a `CreateTodoRequest`.
 *
 * The answer is a result, never a PARTIALLY-honoured request: either the whole of
 * what was asked for, or a sentence saying which part is missing. Adding the to-do
 * while quietly dropping the reminder leaves somebody believing one exists, with
 * nothing on the row to say otherwise.
 */
import { CreateTodoRequest } from '@pendi/types';

/** `remindOpen` is the bell. */
export type TodoDraft = {
	title: string;
	remindOpen: boolean;
	/** The `datetime-local` value — local wall time, `YYYY-MM-DDTHH:mm`. */
	remindAt: string;
	remindEmail: boolean;
};

/** Which control the refusal is about, so the row reddens that one and not
 *  whichever field the reader happens to be in. */
export type TodoDraftField = 'title' | 'remindAt';

export type TodoDraftResult =
	| { ok: true; request: CreateTodoRequest; scheduled: boolean }
	| { ok: false; field: TodoDraftField; message: string };

function remindInstant(local: string): string | null {
	if (!local) return null;
	const at = new Date(local);
	return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** What to send, or what to say instead. Parsed with `CreateTodoRequest` itself,
 *  the schema the API validates against, so the two cannot drift apart on what a
 *  valid to-do is. */
export function todoRequest(d: TodoDraft): TodoDraftResult {
	const title = d.title.trim();
	if (!title) {
		return { ok: false, field: 'title', message: 'Write what’s on your plate first.' };
	}

	const req: CreateTodoRequest = { title, emailReminder: false };
	if (d.remindOpen) {
		const at = remindInstant(d.remindAt);
		// The bell is open, so the reminder is part of what was asked for: refusing
		// the whole add is the point.
		if (!at) {
			return {
				ok: false,
				field: 'remindAt',
				message: 'Pick a time to be reminded — or close the bell to add this without one.'
			};
		}
		req.remindAt = at;
		// From the LOCAL string, not the instant: the person picked a wall-clock day,
		// and `toISOString().slice(0, 10)` is a different day for anyone west of UTC
		// in the evening.
		req.deadline = d.remindAt.slice(0, 10);
		req.emailReminder = d.remindEmail;
	}

	const parsed = CreateTodoRequest.safeParse(req);
	if (!parsed.success) {
		// `deadline` counts as the REMINDER here: the composer has no deadline
		// control, it is derived from the reminder time above, so a `remindAt` that
		// `new Date` accepts but the field cannot describe fails on `deadline` and is
		// still the reminder's fault. A red title would send the person to fix the
		// one part of the row that was fine.
		const at = parsed.error.issues[0]?.path[0];
		const field: TodoDraftField = at === 'remindAt' || at === 'deadline' ? 'remindAt' : 'title';
		return {
			ok: false,
			field,
			message:
				field === 'remindAt'
					? 'That reminder time didn’t come through — pick it again.'
					: 'That didn’t come through — have another look at what you typed.'
		};
	}
	return { ok: true, request: parsed.data, scheduled: d.remindOpen };
}
