// The to-do editor's form contract.
//
// The editor renders the fields but does NOT write: `todos.widget.svelte` owns
// the `ctx.todos.add` / `ctx.todos.update` calls. So the shape they agree on
// lives here rather than in either of them — and it is composed field-by-field
// out of {@link CreateTodoRequest} / {@link UpdateTodoRequest}, so what this
// form accepts is exactly what the API accepts, limits included, and a rule the
// server adds cannot go unsaid here.
//
// That binds the form to the SERVER, and to nothing else: `update_todo` does
// not consume these DTOs — it declares its own input schema and casts past the
// request type — so the two paths can still drift, and today they do (the tool
// clears `deadline` and `notBefore` with an explicit `null`; the DTO has no way
// to say it, so this form cannot offer it). Reconciling that means changing the
// shared request types, which is not this file's to change.
import { z } from 'zod';
import { CreateTodoRequest, DEFAULT_PRIORITY, UpdateTodoRequest, type Todo } from '@pendi/types';

/** Said by the schema for a value of only spaces and by {@link todoFormError}
 *  for an empty one — the same mistake, so the same sentence. */
const BLANK_TITLE = 'Say what needs doing, in as few words as you like.';
const BLANK_STEP = 'Give this step a few words, or remove it.';

/** Zod's "Too small: expected string to have >=1 characters" is a sentence
 *  about a schema; every other message here stays Zod's, because a length limit
 *  it states in numbers is already something a person can act on. */
export const todoFormError: z.core.$ZodErrorMap = (issue) => {
	if (issue.code !== 'too_small') return undefined;
	const path = issue.path ?? [];
	if (path.length === 1 && path[0] === 'title') return BLANK_TITLE;
	if (path[0] === 'subtasks' && path[2] === 'title') return BLANK_STEP;
	return undefined;
};

/**
 * What the editor holds while it is being filled in.
 *
 * `remindAt` takes the UPDATE side's nullable shape, for exactly the reason
 * {@link UpdateTodoRequest.remindAt} documents: `.optional()` alone cannot say
 * "the person cleared the reminder time", so emptying the field left the linked
 * reminder standing and it fired anyway. `null` means remove it.
 */
export const TodoForm = CreateTodoRequest.pick({
	title: true,
	deadline: true,
	priority: true,
	notBefore: true,
	emailReminder: true,
	firstStep: true,
	ifThen: true,
	subtasks: true,
	appeal: true
})
	.extend({
		remindAt: UpdateTodoRequest.shape.remindAt,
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
 * What the editor hands back: the create DTO's fields, with `remindAt` widened
 * to the update side's nullable clear. One object serves both ports because
 * only an EDIT can carry `null` — a new to-do has no reminder to remove.
 */
export type TodoDraft = Omit<CreateTodoRequest, 'remindAt'> & { remindAt?: string | null };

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
	return {
		title: todo?.title ?? '',
		deadline: todo?.deadline,
		// An existing to-do with no reminder starts at `null`, which removes
		// nothing; a NEW one has no reminder to speak about at all.
		remindAt: todo?.remindAt ?? (todo ? null : undefined),
		priority: todo?.priority ?? DEFAULT_PRIORITY,
		notBefore: todo?.notBefore,
		// Never seeded from the to-do: the update port carries no email flag, so
		// there is nothing an edit could send back and nothing it should show.
		// {@link offersEmailReminder} is the other half — the editor asks the
		// question only where the answer travels.
		emailReminder: false,
		firstStep: todo?.firstStep,
		ifThen: todo?.ifThen,
		subtasks: (todo?.subtasks ?? []).map((s) => ({ ...s })),
		appeal: todo?.appeal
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
		deadline: data.deadline || undefined,
		// Editing with the field emptied is an explicit clear; on a NEW to-do
		// there is nothing to clear, so leave it absent.
		remindAt: data.remindAt ?? (editing ? null : undefined),
		priority: data.priority ?? DEFAULT_PRIORITY,
		notBefore: data.notBefore || undefined,
		emailReminder: data.emailReminder,
		firstStep: data.firstStep?.trim() || undefined,
		ifThen: data.ifThen?.trim() || undefined,
		subtasks: subtasks.length ? subtasks : undefined,
		appeal: data.appeal
	};
}
