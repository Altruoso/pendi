// The to-do plate's data, owned by the app (the widgets package stays pure — it
// gets this threaded in via WidgetContext.todos). Mirrors prefs.svelte.ts in
// shape: a small $state class with a singleton. Optimistic writes with a
// toast + reload on failure (lifted verbatim from the old todos-card).
import { toast } from 'svelte-sonner';
import type { Todo } from '@pendi/types';
import { api } from './api.js';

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

	add = async (
		title: string,
		opts?: {
			deadline?: string;
			remindAt?: string;
			priority?: number;
			notBefore?: string;
			emailReminder?: boolean;
			firstStep?: string;
			ifThen?: string;
			subtasks?: { id?: string; title: string; done: boolean }[];
			appeal?: import('@pendi/types').TaskAppeal;
		}
	) => {
		const t = title.trim();
		if (!t) return;
		try {
			const created = await api.createTodo({
				title: t,
				deadline: opts?.deadline,
				remindAt: opts?.remindAt,
				priority: opts?.priority,
				notBefore: opts?.notBefore,
				emailReminder: opts?.emailReminder ?? false,
				firstStep: opts?.firstStep,
				ifThen: opts?.ifThen,
				subtasks: opts?.subtasks,
				appeal: opts?.appeal
			});
			this.items = [created, ...this.items];
		} catch {
			toast.error("Couldn't add that.");
		}
	};

	/** Patch an existing to-do (deadline / reminder / priority / notBefore / title,
	 *  plus the activation scaffold: first step / if-then / subtasks), so the
	 *  dashboard widget can set the same fields the to-dos page does. Optimistic. */
	update = async (
		todo: Todo,
		patch: {
			deadline?: string;
			/** `null` = cleared by the user (drops the linked reminder); absent =
			 *  unchanged. The two must stay distinguishable on the wire. */
			remindAt?: string | null;
			priority?: number;
			notBefore?: string;
			title?: string;
			firstStep?: string;
			ifThen?: string;
			subtasks?: { id?: string; title: string; done: boolean }[];
			appeal?: import('@pendi/types').TaskAppeal;
		}
	) => {
		// Subtask rows need stable ids (the entity requires them); mint any the
		// editor didn't so the optimistic merge stays schema-shaped.
		const normalized = {
			...patch,
			subtasks: patch.subtasks?.map((s) => ({ ...s, id: s.id ?? crypto.randomUUID() }))
		};
		// The wire keeps `remindAt: null` (an explicit clear); the local row has no
		// null, so the optimistic copy drops the field instead of storing one.
		const local = { ...normalized, remindAt: normalized.remindAt ?? undefined };
		this.items = this.items.map((x) => (x.id === todo.id ? { ...x, ...local } : x));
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
