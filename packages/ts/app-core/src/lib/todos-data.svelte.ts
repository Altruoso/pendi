// The to-do plate's data, owned by the app (the widgets package stays pure — it
// gets this threaded in via WidgetContext.todos). Mirrors prefs.svelte.ts in
// shape: a small $state class with a singleton. Optimistic writes with a
// toast + reload on failure (lifted verbatim from the old todos-card).
import { toast } from 'svelte-sonner';
import type { Todo } from '@pendi/types';
import { api } from './api.js';
import {
	applyTodoPatch,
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

	toggle = async (todo: Todo, done: boolean) => {
		this.items = this.items.map((x) =>
			x.id === todo.id ? { ...x, status: done ? 'done' : 'open' } : x
		);
		try {
			await api.updateTodo(todo.id, { status: done ? 'done' : 'open' });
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
