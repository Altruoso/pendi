/**
 * The quick-capture fields, and the one place they become a to-do.
 *
 * Three kinds share one line of input. Two of them WRITE — a to-do, and a
 * reminder, which is a to-do carrying a time — and the third does not: an event
 * hands off to Today's own add-event flow, so it never reaches
 * `CreateTodoRequest` and is kept out of the assembly entirely.
 *
 * Pure (no `$lib`, no Svelte) so the conversion the modal used to do inline —
 * a `datetime-local` field into a wire instant — can be tested. That conversion
 * is where the modal's one silent failure lived: an unreadable time returned
 * early, leaving the modal open, the button live, and nothing said.
 */
import { z } from 'zod';
import { CreateTodoRequest } from '@pendi/types';

/**
 * What a `datetime-local` field produces: the person's own wall clock, with no
 * zone on it. `2026-08-10T14:00` means two in the afternoon WHERE THEY ARE, and
 * a bare `new Date(v)` reads exactly that, which is why the conversion is a
 * conversion and not a passthrough.
 *
 * The shape test is not decoration. `new Date('2026')` is a valid date to
 * JavaScript, so "did it parse" alone would let a stray year through as a
 * reminder for the first of January.
 */
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

const pad = (n: number) => String(n).padStart(2, '0');
const localDayOf = (at: Date) =>
	`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** A local wall-clock field as the wire's UTC instant, or `null` when it isn't
 *  a time at all. */
export function isoFromLocalDateTime(value: string): string | null {
	const raw = value.trim();
	if (!LOCAL_DATETIME.test(raw)) return null;
	const at = new Date(raw);
	if (Number.isNaN(at.getTime())) return null;
	// V8 falls back to a lenient parse when the strict one fails, and that parse
	// ROLLS OVER: `2026-02-31T10:00` comes back as the third of March. Reading
	// the day back and comparing it refuses a date that does not exist instead
	// of quietly moving somebody's reminder to a different one.
	//
	// The DAY only, not the whole stamp: on the morning the clocks go forward
	// there is a wall-clock hour that never happens, the field can still offer
	// it, and every date library in existence resolves it to the hour after. A
	// stamp comparison would refuse that hour once a year for no gain.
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
	// Only a reminder carries a time; the other two kinds ignore the field, so
	// judging it would refuse a form over an input that isn't on screen.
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
 * True when a reminder's time has already gone by.
 *
 * NOT a refusal, and that is a decision rather than an oversight: the API's
 * sweep collects everything due at or before now (`reminders.service.ts` polls
 * `dueAcrossUsers(new Date())` every minute), so a past time is delivered on
 * the next tick rather than dropped. Refusing it would take away a real
 * "remind me the moment this saves", and quietly moving it would be the silent
 * repair PRODUCT.md forbids. So the form says what will happen and lets the
 * person decide.
 */
export function isPast(remindAt: string, now: Date): boolean {
	const iso = isoFromLocalDateTime(remindAt);
	return iso != null && iso <= now.toISOString();
}

/**
 * Where a capture goes: onto the plate as a to-do, over to Today's own
 * add-event flow, or nowhere — and `nowhere` carries the reason, because every
 * silent early return this replaces went nowhere without one.
 */
export type CaptureDestination =
	| { kind: 'todo'; request: z.infer<typeof CreateTodoRequest> }
	| { kind: 'today'; title: string }
	| { kind: 'refused'; reason: string };

/**
 * The three kinds, resolved. Total by construction: every branch ends in a
 * destination, and the refusals name themselves.
 *
 * A reminder IS a to-do with a remind time — the same shape the plate saves —
 * and its `deadline` is the reminder's own local day, so the row lands on the
 * day the person picked rather than on whatever day UTC calls it.
 */
export function destinationOf(d: QuickCaptureFormData): CaptureDestination {
	const title = d.title.trim();
	if (!title) return { kind: 'refused', reason: 'Say what it is.' };
	// An event is a hand-off, not a write: Today opens its Add-Event editor
	// prefilled with this line. Nothing about `CreateTodoRequest` applies.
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
