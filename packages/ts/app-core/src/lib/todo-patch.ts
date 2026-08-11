import type { CreateTodoRequest, TaskAppeal, Todo, TodoSubtask } from '@pendi/types';

/**
 * The to-do write path's agreement with the server, as pure functions.
 *
 * They live here rather than inside `todos-data.svelte.ts` for the reason
 * {@link applyTrackerPatch} does: this is the whole of what the store MEANS by a
 * create, by a patch and by a tick, it is worth testing without a rune compiler
 * in the way, and every bug it has had was a bug about meaning rather than about
 * state.
 */

/** What a widget may set when it CREATES a to-do — {@link WidgetContext.todos.add}'s
 *  options, structurally. Nothing is nullable: `null` means "take this off", and a
 *  to-do that does not exist yet has nothing to take anything off of. */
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

/** What a widget may change on an EXISTING to-do — {@link WidgetContext.todos.update}'s
 *  patch, structurally. **Absent leaves it, `null` REMOVES it, a value replaces
 *  it**; `priority` is not nullable because an absent priority already IS P2. */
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
 * The create request for a new to-do.
 *
 * A SPREAD, not a field list, and that is the entire point of the function.
 * Enumerating the payload is how `notes` and `estimatedMin` came to be writable
 * through chat and silently dropped by the form: the store named nine fields,
 * the caller passed eleven, and the two it had never heard of went nowhere with
 * nothing to say about it — `tsc` cannot miss a key nobody wrote. Spreading
 * makes a field the caller can set a field that travels, by construction.
 */
export function todoCreateInput(title: string, opts?: TodoAddOptions): CreateTodoRequest {
	// `emailReminder` is the one field with a default rather than an absence:
	// `CreateTodoRequest` infers it as required, and "don't email me" is the
	// answer for anyone who was never asked.
	return { ...opts, title, emailReminder: opts?.emailReminder ?? false };
}

/** The patch with an id on every subtask row — the entity requires them, and the
 *  editor mints none for a step somebody just typed. A patch that mentions no
 *  steps keeps the key OFF rather than carrying an empty one. */
export function normalizeTodoPatch(patch: TodoPatchInput): TodoPatchWire {
	const { subtasks, ...rest } = patch;
	if (!subtasks) return rest;
	return { ...rest, subtasks: subtasks.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() })) };
}

/**
 * Apply a wire patch to a cached to-do with the SERVER's own merge semantics.
 *
 * Absent leaves the stored value — that part is just a spread. The clears are
 * what a spread gets wrong: `null` means the person TOOK THE FIELD OFF, and
 * writing that null into a {@link Todo} leaves a row the schema rejects and the
 * readers misread. They ask whether a field is SET, and a null is not absent, so
 * a deleted deadline would keep sorting, keep badging "overdue", and keep its
 * urgency multiplier until something refetched — which is the removal appearing
 * to fail, on the screen of the person who just made it.
 *
 * Deleting the key is what "no deadline" has always looked like everywhere else.
 */
export function applyTodoPatch(t: Todo, patch: TodoPatchWire): Todo {
	const next: Todo = { ...t };
	const row = next as Record<string, unknown>;
	for (const [key, value] of Object.entries(patch)) {
		// A key spelled with `undefined` in it is still "I didn't touch this". A
		// caller that spreads an optional field writes exactly that, and `{ ...row,
		// ...patch }` reads it as an instruction: the inline merge this replaces
		// forced `remindAt` to `undefined` on every patch, so any patch that left
		// the reminder out would have blanked it in the cached row. It never showed,
		// because the editor is the only caller and it always sends one — a bug held
		// off by a habit of the single call site is a bug waiting for the second.
		if (value === undefined) continue;
		if (value === null) delete row[key];
		else row[key] = value;
	}
	return next;
}

/**
 * The row a tick EXPECTS back, so the checkbox can answer before the server does.
 *
 * `completedAt` is the server's field — `TodoRepository.completionWrite` derives
 * it from the transition and `UpdateTodoRequest` has no way to send one, so this
 * never reaches the wire and the instant written here survives only until the
 * answer lands and replaces the row. What it must not do is stand in for that
 * row while saying something the row never says:
 *
 * - **→ done** stamps `t.completedAt ?? at` — set-once, the same rule as the
 *   server's `completedAt = (completedAt ?? $now)`, so re-asserting done keeps
 *   the instant the work actually finished at. An optimistic row with NO stamp
 *   is the honest-looking answer and the wrong one: "Done lately" reads
 *   `completedAt ?? ''` and keeps five, so the unstamped row sorts last and the
 *   thing just ticked is the thing that disappears — for the length of the round
 *   trip, which is exactly the window the optimistic write exists to fill. An
 *   instant a few milliseconds early sorts where the server's will; an absent one
 *   does not sort at all.
 * - **→ open** REMOVES the key, because the server does (`completedAt = NONE`).
 *   Leaving the old stamp behind would be an open to-do carrying a completion
 *   time — a row `Todo` admits, the server never produces, and every reader that
 *   asks "is this finished" by looking for the stamp would misread.
 */
export function applyTodoStatus(t: Todo, status: Todo['status'], at: string): Todo {
	const next: Todo = { ...t, status };
	if (status === 'done') next.completedAt = t.completedAt ?? at;
	else delete next.completedAt;
	return next;
}
