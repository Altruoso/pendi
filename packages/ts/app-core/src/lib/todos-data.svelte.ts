// The to-do plate's data, owned by the app: the widgets package stays pure and
// gets this threaded in through `WidgetContext.todos`. Every write is optimistic,
// with a toast and a reload on failure.
import { toast } from 'svelte-sonner';
import { staleDoneTodos, type ClearDoneAfter, type Todo } from '@pendi/types';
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

	/** `null` REMOVES a field, which the cached row spells as an absent key rather
	 *  than a stored null ({@link applyTodoPatch}). */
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

	/** Optimistic so the checkbox answers now, then REPLACED with the row the
	 *  server stored: `completedAt` is derived at the repository, so the response
	 *  is the only place the real completion instant exists. Keeping the guessed
	 *  row leaves a done to-do that was never finished at any particular time. */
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

	/** Delete finished to-dos — every one of them, or just the ones a plate set to
	 *  clear itself has stopped carrying ({@link staleDoneTodos}).
	 *
	 *  NOT optimistic. The others here take one row back on failure; this takes a
	 *  pile, and a plate that emptied and then half-refilled is worse than one that
	 *  empties a moment late. */
	clearDone = async (only?: Todo[]) => {
		const finished = (only ?? this.items).filter((t) => t.status === 'done');
		if (!finished.length) return;
		const gone = new Set(finished.map((t) => t.id));
		try {
			await Promise.all(finished.map((t) => api.deleteTodo(t.id)));
			this.items = this.items.filter((t) => !gone.has(t.id));
		} catch {
			toast.error("Couldn't clear all of them.");
			await this.load();
		}
	};

	/** What the user asked their plate to keep, applied. Silent by design: this
	 *  runs on load, and a toast for housekeeping nobody just asked for is noise. */
	sweepDone = async (after: ClearDoneAfter | undefined) => {
		const stale = staleDoneTodos(this.items, after);
		if (stale.length) await this.clearDone(stale);
	};
}

export const todosData = new TodosData();
