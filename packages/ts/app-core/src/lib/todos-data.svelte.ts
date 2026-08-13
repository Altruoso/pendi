// The to-do plate's data, owned by the app (the widgets package stays pure — it
// gets this threaded in via WidgetContext.todos). Mirrors prefs.svelte.ts in
// shape: a small $state class with a singleton. Optimistic writes with a
// toast + reload on failure (lifted verbatim from the old todos-card).
import { toast } from 'svelte-sonner';
import type { Todo } from '@pendi/types';
import { api } from './api.js';
import {
	applyTodoPatch,
	applyTodoStatus,
	normalizeTodoPatch,
	todoCreateInput,
	type TodoAddOptions,
	type TodoPatchInput
} from './todo-patch.js';

class TodosData {
	items = $state<Todo[]>([]);
	focusCount = $state(0);

	/** Refetch the list + focus-session count (the card is non-critical). */
	load = async () => {
		try {
			this.items = await api.getTodos();
			const sessions = await api.getFocusSessions();
			this.focusCount = sessions.reduce((n, s) => n + s.completedIntervals, 0);
		} catch {
			/* card is non-critical */
		}
	};

	add = async (title: string, opts?: TodoAddOptions) => {
		const t = title.trim();
		if (!t) return;
		try {
			const created = await api.createTodo(todoCreateInput(t, opts));
			this.items = [created, ...this.items];
		} catch {
			toast.error("Couldn't add that.");
		}
	};

	/** Patch an existing to-do (title / deadline / reminder / priority / notBefore /
	 *  notes / estimate, plus the activation scaffold: first step / if-then /
	 *  subtasks), so the dashboard widget can set the same fields chat can.
	 *  Optimistic — and `null` REMOVES a field, which the cached row spells as an
	 *  absent key rather than a stored null ({@link applyTodoPatch}). */
	update = async (todo: Todo, patch: TodoPatchInput) => {
		const normalized = normalizeTodoPatch(patch);
		this.items = this.items.map((x) => (x.id === todo.id ? applyTodoPatch(x, normalized) : x));
		try {
			await api.updateTodo(todo.id, normalized);
		} catch {
			toast.error("Couldn't update that.");
			await this.load();
		}
	};

	/** Tick a to-do off, or put it back. Optimistic so the checkbox answers now
	 *  ({@link applyTodoStatus} is the row it expects back), then REPLACED with the
	 *  row the server actually stored — the replace `plate-section`'s `setDone` and
	 *  `linkToHobby` already do, and for their reason: `completedAt` is derived at
	 *  the repository, so the answer is the only place the real completion instant
	 *  exists. Spreading a status over the cached row and dropping the response
	 *  left a done to-do that had never been finished at any particular time. */
	toggle = async (todo: Todo, done: boolean) => {
		const status = done ? 'done' : 'open';
		const at = new Date().toISOString();
		this.items = this.items.map((x) => (x.id === todo.id ? applyTodoStatus(x, status, at) : x));
		try {
			const updated = await api.updateTodo(todo.id, { status });
			this.items = this.items.map((x) => (x.id === todo.id ? updated : x));
		} catch {
			toast.error("Couldn't update that.");
			await this.load();
		}
	};

	remove = async (todo: Todo) => {
		this.items = this.items.filter((x) => x.id !== todo.id);
		try {
			await api.deleteTodo(todo.id);
		} catch {
			toast.error("Couldn't delete that.");
			await this.load();
		}
	};
}

export const todosData = new TodosData();
