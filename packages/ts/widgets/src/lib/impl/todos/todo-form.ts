// The to-do editor's form contract.
//
// The editor renders the fields but does NOT write: `todos.widget.svelte` owns
// the `ctx.todos.add` / `ctx.todos.update` calls. So the shape they agree on
// lives here rather than in either of them — and it is composed field-by-field
// out of {@link CreateTodoRequest} / {@link UpdateTodoRequest}, so what this
// form accepts is exactly what the API accepts, limits included, and a rule the
// server adds cannot go unsaid here.
//
// That binds the form to the SERVER, and to nothing else. It used to bind it to
// rather less: `update_todo` declared its own input schema and cast past the
// request type, so the chat door and this one could drift field by field. They
// share one vocabulary now — the tool PICKS its patch out of `UpdateTodoRequest`,
// with no second schema and no cast — and the request types have since learned to
// say "take this off" (`null`) for every to-do field a person can empty.
//
// The widget port those drafts travel through (`../../types.ts`) has since been
// widened to match, in both directions: it carries `notes` and `estimatedMin`,
// which the chat could write and this form had no controls for, and it spells
// every clearable field `T | null`, so a box somebody empties here says the same
// thing chat says. That order mattered — controls first would have been controls
// whose values are dropped one layer down, which is the failure {@link
// offersEmailReminder} exists to document.
//
// Nine gestures on this form remove something, and all nine now reach the
// server. Eight say `null` — the reminder, the deadline, the not-before gate,
// the notes, the estimate, the first step, the if-then, the appeal chip. The
// ninth is `subtasks`, which says `[]` instead: an empty list already means
// "none left", so {@link UpdateTodoRequest} leaves it merely optional and a
// nullable would be a second spelling of one thing. Different word, same
// promise — absence never means removal on a merge.
//
// What is STILL asymmetric: `update_todo` writes none of the scaffold (first
// step, if-then, subtasks), the appeal chips, or the create-time email flag.
// That is not a gate — the rule asks that a capability have a manual door, and
// those five have one. `goalLabel` is neither side's: the plate's hobby menu
// owns the link to a goal.
import { z } from 'zod';
import {
	CreateTodoRequest,
	DEFAULT_PRIORITY,
	UpdateTodoRequest,
	type TaskAppeal,
	type Todo
} from '@pendi/types';

/** Said by the schema for a value of only spaces and by {@link todoFormError}
 *  for an empty one — the same mistake, so the same sentence. */
const BLANK_TITLE = 'Say what needs doing, in as few words as you like.';
const BLANK_STEP = 'Give this step a few words, or remove it.';

/**
 * The two refusals only this form can word, because the sentence depends on
 * WHERE the empty box is: `title` is the to-do, `subtasks.n.title` is a step,
 * and they ask for different things. That is the whole of what stays here.
 *
 * Everything else falls through — `undefined` — to the house map installed at
 * client boot (`@pendi/types`' `form-voice.ts`), which words each bound once
 * beside the rule that raises it and reads the number off the schema. This map
 * used to end with "every other message here stays Zod's, because a length limit
 * it states in numbers is already something a person can act on"; a step past
 * 200 characters answered "Too big: expected string to have <=200 characters",
 * and that was never something to act on so much as something to decode.
 */
export const todoFormError: z.core.$ZodErrorMap = (issue) => {
	if (issue.code !== 'too_small') return undefined;
	const path = issue.path ?? [];
	if (path.length === 1 && path[0] === 'title') return BLANK_TITLE;
	if (path[0] === 'subtasks' && path[2] === 'title') return BLANK_STEP;
	return undefined;
};

// ── The two time boxes: a wall clock on screen, an instant on the wire ───────
//
// A `datetime-local` input shows a WALL CLOCK — `2026-08-12T14:00` means two in
// the afternoon WHERE THE PERSON IS — while `remindAt` and `notBefore` travel as
// UTC instants. The editor used to read the box with `new Date(v)` (which reads
// it as local, correctly) but FILL it by slicing the stored string
// (`'2026-08-12T08:30:00.000Z'.slice(0, 16)`), which is the UTC wall clock. The
// two directions therefore disagreed by the offset: east of Greenwich a reminder
// set for 14:00 opened showing 08:30, and moving it to the next day without
// touching the time box wrote 08:30 back — somebody's reminder moved hours by
// itself, which is the silent repair this whole file exists to stop. Quick
// capture, which creates these same to-dos, has always converted properly, so
// this was also two editors of one to-do that did not agree about its time.
//
// Kept here rather than in the component so both directions can be tested, and
// so they can only ever change together.

/** The shape a `datetime-local` box produces. The test is not decoration:
 *  `new Date('2026')` is a valid date to JavaScript, so "did it parse" alone
 *  would let a stray year through as a reminder for the first of January. */
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const pad = (n: number) => String(n).padStart(2, '0');

/** A stored instant as the wall clock the box should show. Empty for a time
 *  that is absent or unreadable — a box has nothing to say about either. */
export function localDateTimeOf(iso?: string | null): string {
	if (!iso) return '';
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return '';
	return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * What the box holds as the instant it means, or `null` when it isn't a time at
 * all — where `null` reaches the field's own "there is no time here" branch
 * rather than throwing. `new Date('nonsense').toISOString()` raises a
 * RangeError, and it used to do so inside a bound setter, which is the one place
 * a throw has nowhere to go.
 */
export function isoFromLocalDateTime(value: string): string | null {
	const raw = value.trim();
	if (!LOCAL_DATETIME.test(raw)) return null;
	const at = new Date(raw);
	if (Number.isNaN(at.getTime())) return null;
	// V8 falls back to a lenient parse when the strict one fails, and that parse
	// ROLLS OVER: `2026-02-31T10:00` comes back as the third of March. Reading the
	// day back refuses a date that does not exist instead of quietly moving
	// somebody's reminder to a different one. The DAY only: on the morning the
	// clocks go forward there is a wall-clock hour that never happens, and every
	// date library resolves it to the hour after rather than refusing it.
	return localDateTimeOf(at.toISOString()).slice(0, 10) === raw.slice(0, 10)
		? at.toISOString()
		: null;
}

/**
 * What an emptied control MEANS on the wire.
 *
 * `null` on an EDIT — take this off — and absent on a CREATE, which has nothing
 * to take off. Absent is what a merge patch reads as "I didn't touch this", so a
 * field somebody visibly emptied has to say `null` or the removal is a gesture
 * the server never hears; that is {@link UpdateTodoRequest}'s whole subject.
 *
 * An empty STRING is an emptied box. A `0` is not: it is a number somebody
 * typed, and the schema gets to refuse it out loud rather than this quietly
 * reading it as a clear. (`estimatedMin` starts at 5, so 0 is always wrong —
 * "wrong" and "removed" are different answers and the person deserves the one
 * they meant.)
 *
 * Shared by the bound setters in the editor and by {@link todoDraft}, so the box
 * and the payload cannot come to different conclusions about the same blank.
 */
export function emptied<T extends string | number>(
	value: T | null | undefined,
	editing: boolean
): T | null | undefined {
	const gone = value === undefined || value === null || value === '';
	return gone ? (editing ? null : undefined) : value;
}

/**
 * What the editor holds while it is being filled in.
 *
 * The clearable fields take the UPDATE side's nullable shape, for exactly the
 * reason {@link UpdateTodoRequest} documents: `.optional()` alone cannot say
 * "the person cleared this", so emptying the reminder left it standing and it
 * fired anyway. `null` means remove it.
 */
export const TodoForm = CreateTodoRequest.pick({
	title: true,
	priority: true,
	emailReminder: true,
	subtasks: true
})
	.extend({
		remindAt: UpdateTodoRequest.shape.remindAt,
		deadline: UpdateTodoRequest.shape.deadline,
		notBefore: UpdateTodoRequest.shape.notBefore,
		notes: UpdateTodoRequest.shape.notes,
		estimatedMin: UpdateTodoRequest.shape.estimatedMin,
		firstStep: UpdateTodoRequest.shape.firstStep,
		ifThen: UpdateTodoRequest.shape.ifThen,
		// A chip is emptied by DESELECTING it, which is the same statement an
		// emptied box makes and needs the same `null` to travel.
		appeal: UpdateTodoRequest.shape.appeal,
		// The same element schema and the same cap, only always PRESENT: the
		// editor indexes into this list to render it, and an absent-vs-empty
		// distinction it has no way to show is a distinction it should not carry.
		// {@link todoDraft} sends an empty list as absent again.
		subtasks: CreateTodoRequest.shape.subtasks.unwrap().default([])
	})
	.check((ctx) => {
		const v = ctx.value;
		// `min(1)` admits "   ", which is not a title anybody typed. Only for a
		// value that HAS characters: an empty one already fails `min(1)`, and one
		// empty box does not want two sentences about it — {@link todoFormError}
		// gives that one this same wording.
		if (typeof v?.title === 'string' && v.title.length > 0 && v.title.trim().length === 0)
			ctx.issues.push({ code: 'custom', input: v.title, path: ['title'], message: BLANK_TITLE });
		// A step emptied to spaces is the same blank the schema already refuses
		// outright — and a blank step is a question for its owner, not a row for
		// the editor to quietly drop on the way out.
		(v?.subtasks ?? []).forEach((s, i) => {
			if (typeof s?.title === 'string' && s.title.length > 0 && s.title.trim().length === 0)
				ctx.issues.push({
					code: 'custom',
					input: s.title,
					path: ['subtasks', i, 'title'],
					message: BLANK_STEP
				});
		});
	});
export type TodoFormData = z.infer<typeof TodoForm>;

/**
 * What the editor hands back: the create DTO's fields, with every field a person
 * can EMPTY widened to the update side's nullable clear. One object serves both
 * ports because only an EDIT can carry `null` — a new to-do has nothing to
 * remove, so {@link todoDraft} sends absence there instead.
 */
export type TodoDraft = Omit<
	CreateTodoRequest,
	| 'remindAt'
	| 'deadline'
	| 'notBefore'
	| 'notes'
	| 'estimatedMin'
	| 'firstStep'
	| 'ifThen'
	| 'appeal'
> & {
	remindAt?: string | null;
	deadline?: string | null;
	notBefore?: string | null;
	notes?: string | null;
	estimatedMin?: number | null;
	firstStep?: string | null;
	ifThen?: string | null;
	appeal?: TaskAppeal | null;
};

/**
 * The editor's starting data — from the to-do being edited, or blank for a new
 * one.
 *
 * Seeded from the to-do, not from the schema: superforms defaults every
 * NULLABLE field to `null`, so a form built from the bare schema would open
 * carrying a clear for a reminder nobody touched. Seeding also means an
 * untouched reminder is submitted as the exact instant it was stored, rather
 * than re-derived from the local-time box it is displayed in.
 */
export function todoFormSeed(todo?: Todo | null): TodoFormData {
	// An existing to-do with an empty field starts at `null`, which removes
	// nothing; a NEW one has no such field to speak about at all. Same rule for
	// every clearable box, via the same helper the setters use.
	const seed = <T extends string | number>(value: T | undefined) => emptied(value, !!todo);
	return {
		title: todo?.title ?? '',
		deadline: seed(todo?.deadline),
		remindAt: seed(todo?.remindAt),
		priority: todo?.priority ?? DEFAULT_PRIORITY,
		notBefore: seed(todo?.notBefore),
		notes: seed(todo?.notes),
		estimatedMin: seed(todo?.estimatedMin),
		// Never seeded from the to-do: the update port carries no email flag, so
		// there is nothing an edit could send back and nothing it should show.
		// {@link offersEmailReminder} is the other half — the editor asks the
		// question only where the answer travels.
		emailReminder: false,
		firstStep: seed(todo?.firstStep),
		ifThen: seed(todo?.ifThen),
		subtasks: (todo?.subtasks ?? []).map((s) => ({ ...s })),
		appeal: seed(todo?.appeal)
	};
}

/**
 * Whether the editor offers "Also email me" — a NEW to-do that has a reminder
 * time on it, and only that.
 *
 * `WidgetContext.todos.update`'s patch has no `emailReminder`, so
 * `todos.widget.svelte` has nowhere to put one: on an EDIT the switch took a
 * person's answer, dropped it at save, and left them believing they had
 * changed something. A control that cannot keep what it is given is worse than
 * no control. Creating is where the flag reaches the server, so creating is
 * where the question is asked. (Widening the port is a shared contract this
 * track does not own.)
 */
export function offersEmailReminder(data: TodoFormData, editing: boolean): boolean {
	return !editing && Boolean(data.remindAt);
}

/**
 * The validated form as the two to-do ports take it.
 *
 * Trimming is normalisation — "  Register  " and "Register" are the same
 * words. Everything else travels as typed: no blank step is dropped, no field
 * is substituted, and nothing is repaired on the way past.
 */
export function todoDraft(data: TodoFormData, editing: boolean): TodoDraft {
	const subtasks = data.subtasks.map((s) => ({ ...s, title: s.title.trim() }));
	return {
		title: data.title.trim(),
		// Editing with the box emptied is an explicit clear; on a NEW to-do there
		// is nothing to clear, so leave it absent. `|| undefined` used to be the
		// whole of this line, which sent "unchanged" for every removal but the
		// reminder's — the clear reached the wire as an absent key and the stored
		// value outlived the gesture that removed it.
		deadline: emptied(data.deadline, editing),
		remindAt: emptied(data.remindAt, editing),
		priority: data.priority ?? DEFAULT_PRIORITY,
		notBefore: emptied(data.notBefore, editing),
		notes: emptied(data.notes?.trim(), editing),
		estimatedMin: emptied(data.estimatedMin, editing),
		emailReminder: data.emailReminder,
		firstStep: emptied(data.firstStep?.trim(), editing),
		ifThen: emptied(data.ifThen?.trim(), editing),
		// The ninth clear, and the only one NOT spelled `null`: an empty list
		// already says "none left", so {@link UpdateTodoRequest} deliberately leaves
		// `subtasks` merely optional and `[]` is the removal. This line ignored
		// `editing` and sent absence for both, so taking the last step off a to-do
		// and saving put the step straight back on screen — the removal that
		// appears to fail, one line below the eight that no longer do.
		subtasks: subtasks.length ? subtasks : editing ? [] : undefined,
		// A deselected chip lands here as `undefined` — the same "gone" an emptied
		// box makes — so it needs no shape of its own.
		appeal: emptied(data.appeal, editing)
	};
}
