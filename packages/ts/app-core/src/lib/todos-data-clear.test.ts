import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Todo } from '@pendi/types';

/**
 * The plate's bulk deletes: the button's "clear every finished one" and the
 * setting's "clear the ones past the horizon". Both land on the same code, and
 * the thing that must never regress is WHICH rows go — a bulk delete that takes
 * an open to-do takes work nobody finished.
 *
 * `$state` is stubbed the way this package's other store tests stub it (a
 * `.svelte.ts` module compiled outside the Svelte pipeline), so the store is a
 * plain object here.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		deleteTodo: vi.fn<(id: string) => Promise<void>>(),
		getTodos: vi.fn<() => Promise<Todo[]>>(),
		getFocusSessions: vi.fn(),
		error: vi.fn<(m: string) => void>()
	};
});

vi.mock('./api.js', () => ({
	api: {
		deleteTodo: (id: string) => h.deleteTodo(id),
		getTodos: () => h.getTodos(),
		getFocusSessions: () => h.getFocusSessions()
	}
}));
vi.mock('svelte-sonner', () => ({ toast: { error: (m: string) => h.error(m) } }));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const todo = (id: string, over: Partial<Todo> = {}): Todo =>
	({
		id,
		title: id,
		status: 'open',
		createdAt: new Date(NOW - 400 * DAY).toISOString(),
		...over
	}) as Todo;
const done = (id: string, agoMs: number): Todo =>
	todo(id, { status: 'done', completedAt: new Date(NOW - agoMs).toISOString() });

async function freshStore(items: Todo[]) {
	vi.resetModules();
	const { todosData } = await import('./todos-data.svelte.js');
	todosData.items = items;
	return todosData;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.deleteTodo.mockResolvedValue(undefined);
});

describe('clearDone', () => {
	it('deletes every finished to-do and no open one', async () => {
		const store = await freshStore([
			todo('open-a'),
			done('d1', DAY),
			todo('open-b'),
			done('d2', 0)
		]);
		await store.clearDone();
		expect(h.deleteTodo.mock.calls.map(([id]) => id).sort()).toEqual(['d1', 'd2']);
		expect(store.items.map((t) => t.id)).toEqual(['open-a', 'open-b']);
	});

	it('asks the server for nothing when there is nothing finished', async () => {
		const store = await freshStore([todo('open-a')]);
		await store.clearDone();
		expect(h.deleteTodo).not.toHaveBeenCalled();
	});

	it('will not delete an OPEN to-do it is handed explicitly', async () => {
		// The one bulk delete on the plate is the harmless one, whatever a caller
		// passes — the filter is inside, not at the call sites.
		const store = await freshStore([todo('open-a'), done('d1', DAY)]);
		await store.clearDone([todo('open-a'), done('d1', DAY)]);
		expect(h.deleteTodo.mock.calls.map(([id]) => id)).toEqual(['d1']);
	});

	it('refetches rather than guessing when a delete fails', async () => {
		const store = await freshStore([todo('open-a'), done('d1', DAY), done('d2', DAY)]);
		h.deleteTodo.mockRejectedValueOnce(new Error('nope'));
		h.getTodos.mockResolvedValue([todo('open-a'), done('d2', DAY)]);
		h.getFocusSessions.mockResolvedValue([]);
		await store.clearDone();
		expect(h.error).toHaveBeenCalled();
		// Not a half-emptied list assembled locally: the server's answer.
		expect(store.items.map((t) => t.id)).toEqual(['open-a', 'd2']);
	});
});

describe('sweepDone', () => {
	it('does nothing at all when the plate was never asked to clear itself', async () => {
		const store = await freshStore([done('old', 400 * DAY)]);
		await store.sweepDone(undefined);
		await store.sweepDone('never');
		expect(h.deleteTodo).not.toHaveBeenCalled();
	});

	it('takes only what is past the horizon', async () => {
		const store = await freshStore([
			todo('open-a'),
			done('yesterday', 1.5 * DAY),
			done('this-morning', 2 * 60 * 60 * 1000)
		]);
		await store.sweepDone('day');
		expect(h.deleteTodo.mock.calls.map(([id]) => id)).toEqual(['yesterday']);
		expect(store.items.map((t) => t.id)).toEqual(['open-a', 'this-morning']);
	});
});
