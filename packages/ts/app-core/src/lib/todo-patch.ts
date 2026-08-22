import type { CreateTodoRequest, TaskAppeal, Todo, TodoSubtask } from '@pendi/types';

/** The to-do write path's agreement with the server, as pure functions — kept out
 *  of `todos-data.svelte.ts` so it can be tested without a rune compiler in the
 *  way, as {@link applyTrackerPatch} is. */

/** Nothing is nullable: `null` means "take this off", and a to-do that does not
 *  exist yet has nothing to take anything off of. */
export interface TodoAddOptions {
	deadline?: string;
	remindAt?: string;
	priority?: number;
	notBefore?: string;
	notes?: string;
	estimatedMin?: number;
	emailReminder?: boolean;
	firstStep?: string;
	ifThen?: string;
	subtasks?: { id?: string; title: string; done: boolean }[];
	appeal?: TaskAppeal;
}

/** {@link WidgetContext.todos.update}'s patch, structurally. **Absent leaves it,
 *  `null` REMOVES it, a value replaces it**; `priority` is not nullable because an
 *  absent priority already IS P2. */
export interface TodoPatchInput {
	title?: string;
	deadline?: string | null;
	remindAt?: string | null;
	priority?: number;
	notBefore?: string | null;
	notes?: string | null;
	estimatedMin?: number | null;
	firstStep?: string | null;
	ifThen?: string | null;
	subtasks?: { id?: string; title: string; done: boolean }[];
	/** `null` = the chip was deselected. It toggles OFF on screen either way, so
	 *  an absent key is the control disagreeing with the row. */
	appeal?: TaskAppeal | null;
}

/** The patch once its subtask rows have ids — what goes on the wire AND into the
 *  cache, so the two carry the same list rather than two versions of it. */
export type TodoPatchWire = Omit<TodoPatchInput, 'subtasks'> & { subtasks?: TodoSubtask[] };

/**
 * A SPREAD, not a field list, and that is the entire point of the function: `tsc`
 * cannot miss a key nobody wrote, so enumerating the payload is how a field the
 * caller can set goes nowhere with nothing said about it.
 */
export function todoCreateInput(title: string, opts?: TodoAddOptions): CreateTodoRequest {
	// The one field with a default rather than an absence: `CreateTodoRequest`
	// infers it as required, and "don't email me" is the answer for anyone who was
	// never asked.
	return { ...opts, title, emailReminder: opts?.emailReminder ?? false };
}

/** The entity requires an id on every subtask row and the editor mints none. A
 *  patch that mentions no steps keeps the key OFF, not an empty one. */
export function normalizeTodoPatch(patch: TodoPatchInput): TodoPatchWire {
	const { subtasks, ...rest } = patch;
	if (!subtasks) return rest;
	return { ...rest, subtasks: subtasks.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() })) };
}

/**
 * Apply a wire patch to a cached to-do with the SERVER's own merge semantics. The
 * CLEARS are what a plain spread gets wrong: readers ask whether a field is SET and
 * a `null` is not absent, so a deleted deadline would keep sorting and keep badging
 * "overdue" until something refetched.
 */
export function applyTodoPatch(t: Todo, patch: TodoPatchWire): Todo {
	const next: Todo = { ...t };
	const row = next as Record<string, unknown>;
	for (const [key, value] of Object.entries(patch)) {
		// A key spelled with `undefined` in it is still "I didn't touch this", which
		// is what a caller spreading an optional field writes — and what
		// `{ ...row, ...patch }` would read as an instruction to blank the field.
		if (value === undefined) continue;
		if (value === null) delete row[key];
		else row[key] = value;
	}
	return next;
}

/**
 * The row a tick EXPECTS back, so the checkbox can answer before the server does.
 * `completedAt` is the server's field and never reaches the wire, so what this must
 * not do is stand in for the real row while saying something it never says: done
 * stamps `completedAt ?? at`, set-once like the server's own rule, and open REMOVES
 * the key rather than leaving a completion time on an open to-do.
 *
 * An UNSTAMPED optimistic done is the honest-looking answer and the wrong one:
 * "Done lately" sorts on `completedAt ?? ''`, so the thing just ticked is the thing
 * that disappears for the length of the round trip.
 */
export function applyTodoStatus(t: Todo, status: Todo['status'], at: string): Todo {
	const next: Todo = { ...t, status };
	if (status === 'done') next.completedAt = t.completedAt ?? at;
	else delete next.completedAt;
	return next;
}
