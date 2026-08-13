import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Todo } from '@pendi/types';

/**
 * The to-do store's write paths, at the seam where the optimistic row meets the
 * server's answer.
 *
 * `todo-patch.test.ts` covers what a row MEANS after a tick; this file covers
 * whether the store ever looks at the reply. It is the half that was wrong:
 * `toggle` spread a status over the cached row and threw the response away, so
 * the row kept no completion instant and the item just ticked sorted to the
 * bottom of every read that asks when it was finished.
 *
 * Two accommodations, both stated rather than hidden. `vitest.config.ts` is
 * deliberately plugin-free — no `$app`, no component mounting — so the singleton
 * modules the store pulls in are mocked (the pattern `store-purchase.test.ts`
 * already uses), and `$state` is stubbed to the identity before the module
 * loads. That leaves a plain class whose fields are plain arrays, which is
 * exactly the subject: what `toggle` DOES to the list. Whether Svelte notices
 * the assignment is Svelte's to prove, not this file's.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		updateTodo: vi.fn<(id: string, patch: { status?: string }) => Promise<Todo>>(),
		getTodos: vi.fn<() => Promise<Todo[]>>(async () => []),
		getFocusSessions: vi.fn<() => Promise<{ completedIntervals: number }[]>>(async () => []),
		error: vi.fn<(message: string) => void>()
	};
});

vi.mock('./api.js', () => ({
	api: {
		updateTodo: (id: string, patch: { status?: string }) => h.updateTodo(id, patch),
		getTodos: () => h.getTodos(),
		getFocusSessions: () => h.getFocusSessions()
	}
}));
vi.mock('svelte-sonner', () => ({ toast: { error: h.error } }));

const OPEN: Todo = {
	id: 't1',
	title: 'Renew the library books',
	status: 'open',
	createdAt: '2026-08-01T00:00:00.000Z'
};

/** The instant only the server knows. Deliberately not a time the client could
 *  arrive at on its own, so a row carrying it can only have come from the reply. */
const SERVER_STAMP = '2026-08-11T18:20:31.007Z';
const DONE: Todo = { ...OPEN, status: 'done', completedAt: SERVER_STAMP };

/** A store with module state of its own — `todosData` is a singleton, so each
 *  test gets a fresh module the way `store-purchase.test.ts` does. */
async function freshStore(items: Todo[]) {
	vi.resetModules();
	const { todosData } = await import('./todos-data.svelte.js');
	todosData.items = items;
	return todosData;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getTodos.mockResolvedValue([]);
	h.getFocusSessions.mockResolvedValue([]);
});

describe('ticking a to-do off', () => {
	it('keeps the row the SERVER stored, completion instant and all', async () => {
		h.updateTodo.mockResolvedValue(DONE);
		const store = await freshStore([OPEN]);
		await store.toggle(OPEN, true);
		expect(h.updateTodo).toHaveBeenCalledWith('t1', { status: 'done' });
		// Not "has some stamp" — THE stamp. A row that guessed its own instant
		// passes an existence check and still disagrees with the server.
		expect(store.items[0]).toEqual(DONE);
		expect(store.items[0].completedAt).toBe(SERVER_STAMP);
	});

	it('answers the checkbox before the server does, and already looks finished', async () => {
		// The optimistic half, pinned: the reply is held open, and the row on screen
		// in the meantime is a done row with a completion instant — because "done,
		// finished at no particular time" is the row that vanishes from "Done
		// lately" for the length of the round trip.
		let answer: (t: Todo) => void = () => {};
		h.updateTodo.mockReturnValue(new Promise<Todo>((res) => (answer = res)));
		const store = await freshStore([OPEN]);
		const inFlight = store.toggle(OPEN, true);
		expect(store.items[0].status).toBe('done');
		expect(store.items[0].completedAt).toBeTruthy();
		expect(store.items[0].completedAt).not.toBe(SERVER_STAMP);
		answer(DONE);
		await inFlight;
		expect(store.items[0].completedAt).toBe(SERVER_STAMP);
	});

	it('leaves no stamp on a to-do put back on the plate', async () => {
		// The server answers a re-open with the field gone. A merge would keep the
		// old instant and leave an open to-do that was finished at 18:20.
		h.updateTodo.mockResolvedValue(OPEN);
		const store = await freshStore([DONE]);
		await store.toggle(DONE, false);
		expect(h.updateTodo).toHaveBeenCalledWith('t1', { status: 'open' });
		expect(store.items[0].status).toBe('open');
		expect('completedAt' in store.items[0]).toBe(false);
	});

	it('touches only the row that was ticked', async () => {
		h.updateTodo.mockResolvedValue(DONE);
		const other: Todo = { ...OPEN, id: 't2', title: 'Call the dentist' };
		const store = await freshStore([OPEN, other]);
		await store.toggle(OPEN, true);
		expect(store.items[1]).toBe(other);
	});

	it('says so and refetches when the write fails', async () => {
		// Unchanged by this pass, and worth holding: the optimistic row is a claim
		// about the server, so when the server refuses it the list goes back to
		// whatever the server actually has rather than to a guess.
		h.updateTodo.mockRejectedValue(new Error('offline'));
		h.getTodos.mockResolvedValue([OPEN]);
		const store = await freshStore([OPEN]);
		await store.toggle(OPEN, true);
		expect(h.error).toHaveBeenCalledWith("Couldn't update that.");
		expect(store.items).toEqual([OPEN]);
	});
});
