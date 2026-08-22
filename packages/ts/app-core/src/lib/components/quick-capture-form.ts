/**
 * The quick-capture fields, and the one place they become a to-do. Two of the three
 * kinds WRITE — a to-do, and a reminder, which is a to-do carrying a time; an event
 * hands off to Today's add-event flow and never reaches `CreateTodoRequest`.
 */
import { z } from 'zod';
import { CreateTodoRequest } from '@pendi/types';

/** What a `datetime-local` field produces: a wall clock with no zone on it. The
 *  SHAPE test is not decoration — `new Date('2026')` is a valid date to JavaScript,
 *  so "did it parse" alone lets a stray year through as a reminder for New Year's
 *  Day. */
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

const pad = (n: number) => String(n).padStart(2, '0');
const localDayOf = (at: Date) =>
	`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** A local wall-clock field as the wire's UTC instant, or `null` when it is not a
 *  time at all. */
export function isoFromLocalDateTime(value: string): string | null {
	const raw = value.trim();
	if (!LOCAL_DATETIME.test(raw)) return null;
	const at = new Date(raw);
	if (Number.isNaN(at.getTime())) return null;
	// V8 falls back to a lenient parse when the strict one fails, and that parse
	// ROLLS OVER: `2026-02-31T10:00` comes back as the third of March. Reading the
	// day back refuses a date that does not exist rather than quietly moving
	// somebody's reminder. The DAY only, not the whole stamp — on the morning the
	// clocks go forward there is a wall-clock hour that never happens and every
	// date library resolves it to the hour after.
	return localDayOf(at) === raw.slice(0, 10) ? at.toISOString() : null;
}

const QuickCaptureFields = z.object({
	kind: z.enum(['todo', 'reminder', 'event']).default('todo'),
	title: z.string().default(''),
	/** A `datetime-local` value, NOT the wire's ISO instant — see
	 *  {@link isoFromLocalDateTime}. Empty unless the kind is a reminder. */
	remindAt: z.string().default('')
});
export type QuickCaptureFormData = z.infer<typeof QuickCaptureFields>;

export const QuickCaptureForm = QuickCaptureFields.superRefine((d, ctx) => {
	if (!d.title.trim()) {
		ctx.addIssue({ code: 'custom', path: ['title'], message: 'Say what it is.' });
	}
	// Only a reminder carries a time; judging the field on the other two kinds
	// refuses a form over an input that is not on screen.
	if (d.kind !== 'reminder') return;
	if (!d.remindAt.trim()) {
		ctx.addIssue({ code: 'custom', path: ['remindAt'], message: 'A reminder needs a time.' });
	} else if (!isoFromLocalDateTime(d.remindAt)) {
		ctx.addIssue({
			code: 'custom',
			path: ['remindAt'],
			message: "That isn't a date and time Pendi can read."
		});
	}
});

/**
 * True when a reminder's time has already gone by — a NOTICE, never a refusal.
 * The API's sweep collects everything due at or before now, so a past time is
 * delivered on the next tick rather than dropped, and "remind me the moment this
 * saves" is a real thing to want. Moving it quietly would be the silent repair
 * PRODUCT.md forbids.
 */
export function isPast(remindAt: string, now: Date): boolean {
	const iso = isoFromLocalDateTime(remindAt);
	return iso != null && iso <= now.toISOString();
}

/** Where a capture goes. `refused` carries its reason, so nothing can end in a
 *  silent early return. */
export type CaptureDestination =
	| { kind: 'todo'; request: z.infer<typeof CreateTodoRequest> }
	| { kind: 'today'; title: string }
	| { kind: 'refused'; reason: string };

/** A reminder IS a to-do with a remind time, and its `deadline` is the reminder's
 *  own LOCAL day, so the row lands on the day the person picked rather than on
 *  whatever day UTC calls it. */
export function destinationOf(d: QuickCaptureFormData): CaptureDestination {
	const title = d.title.trim();
	if (!title) return { kind: 'refused', reason: 'Say what it is.' };
	// A hand-off, not a write: Today opens its Add-Event editor prefilled with this
	// line, and nothing about `CreateTodoRequest` applies.
	if (d.kind === 'event') return { kind: 'today', title };

	const request: Record<string, unknown> = { title, emailReminder: false };
	if (d.kind === 'reminder') {
		const iso = isoFromLocalDateTime(d.remindAt);
		if (!iso) {
			return {
				kind: 'refused',
				reason: d.remindAt.trim()
					? "That isn't a date and time Pendi can read."
					: 'A reminder needs a time.'
			};
		}
		request.remindAt = iso;
		request.deadline = d.remindAt.slice(0, 10);
	}

	const parsed = CreateTodoRequest.safeParse(request);
	if (!parsed.success) {
		return {
			kind: 'refused',
			reason: parsed.error.issues[0]?.message ?? 'Pendi could not save that.'
		};
	}
	return { kind: 'todo', request: parsed.data };
}
