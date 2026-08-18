import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tracker } from '@pendi/types';

/**
 * The tap path, which used to be a lost update.
 *
 * Logging a day was a read-modify-WRITE of the whole series: two taps both read
 * `3`, both wrote `4`, and one of them was simply gone. That race stopped being
 * theoretical the moment a phone widget, a browser tab and a chat bot could all
 * log the same second (docs/BOT.md). A tap now sends a signed DELTA, which
 * commutes — so this file is mostly about proving that the deltas leaving here
 * are the ones the user actually expressed, and that the OTHER door (the
 * wholesale write, which edits still need) can't interleave into a double count.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton modules are
 * mocked — the `todos-data.test.ts` pattern.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getTracker: vi.fn<(id: string) => Promise<Tracker | null>>(),
		logTracker:
			vi.fn<
				(
					id: string,
					input: { date?: string; delta: number }
				) => Promise<{ date: string; value: number }>
			>(),
		updateTracker: vi.fn<(id: string, patch: unknown) => Promise<Tracker>>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getTracker: (id: string) => h.getTracker(id),
		logTracker: (id: string, input: { date?: string; delta: number }) => h.logTracker(id, input),
		updateTracker: (id: string, patch: unknown) => h.updateTracker(id, patch)
	}
}));

const ID = 'tr1';
const DAY = '2026-08-11';

function tracker(counts: Record<string, number> = {}): Tracker {
	return {
		id: ID,
		name: 'Water',
		source: 'manual',
		createdAt: '2026-08-01T00:00:00.000Z',
		data: { counts }
	} as Tracker;
}

/** A fresh module per test — `trackerState` is a singleton with its own timers. */
async function freshStore(counts: Record<string, number> = {}) {
	vi.resetModules();
	const { trackerState } = await import('./tracker-state.svelte.js');
	h.getTracker.mockResolvedValue(tracker(counts));
	trackerState.resolve(ID);
	await vi.advanceTimersByTimeAsync(0);
	return trackerState;
}

const countOf = (store: { resolve(id: string): Tracker | null | undefined }, date = DAY) =>
	store.resolve(ID)?.data.counts[date];

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers();
	h.logTracker.mockImplementation(async (_id, input) => ({
		date: input.date ?? DAY,
		value: 99
	}));
	h.updateTracker.mockImplementation(async () => tracker());
});

afterEach(() => {
	vi.useRealTimers();
});

describe('coalescing', () => {
	it('sends three taps as one +3', async () => {
		const store = await freshStore({ [DAY]: 1 });
		store.bump(ID, DAY, 1);
		store.bump(ID, DAY, 1);
		store.bump(ID, DAY, 1);

		// Optimistic straight away, and nothing on the wire yet.
		expect(countOf(store)).toBe(4);
		expect(h.logTracker).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(800);
		expect(h.logTracker).toHaveBeenCalledTimes(1);
		expect(h.logTracker).toHaveBeenCalledWith(ID, { date: DAY, delta: 3 });
		// Never the old door for a tap.
		expect(h.updateTracker).not.toHaveBeenCalled();
	});

	it('keeps a separate sum per day', async () => {
		const store = await freshStore();
		store.bump(ID, DAY, 1);
		store.bump(ID, '2026-08-10', 2);
		store.bump(ID, DAY, 1);
		await vi.advanceTimersByTimeAsync(800);

		expect(h.logTracker).toHaveBeenCalledTimes(2);
		expect(h.logTracker).toHaveBeenCalledWith(ID, { date: DAY, delta: 2 });
		expect(h.logTracker).toHaveBeenCalledWith(ID, { date: '2026-08-10', delta: 2 });
	});

	it('cancels out to nothing when a tap is undone', async () => {
		const store = await freshStore({ [DAY]: 2 });
		store.bump(ID, DAY, 1);
		store.bump(ID, DAY, -1);
		await vi.advanceTimersByTimeAsync(800);
		expect(h.logTracker).not.toHaveBeenCalled();
		expect(countOf(store)).toBe(2);
	});

	it('never sends a decrement it did not visibly apply', async () => {
		// The day reads 0; pressing minus changes nothing on screen, so it must not
		// quietly decrement a total somebody else has been adding to.
		const store = await freshStore({});
		store.bump(ID, DAY, -1);
		await vi.advanceTimersByTimeAsync(800);
		expect(h.logTracker).not.toHaveBeenCalled();
	});

	it('takes the server total, which may include somebody else s increments', async () => {
		const store = await freshStore({ [DAY]: 1 });
		h.logTracker.mockResolvedValue({ date: DAY, value: 7 });
		store.bump(ID, DAY, 1);
		expect(countOf(store)).toBe(2);
		await vi.advanceTimersByTimeAsync(800);
		expect(countOf(store)).toBe(7);
	});

	it('drops the day when the server floors it at zero', async () => {
		const store = await freshStore({ [DAY]: 1 });
		h.logTracker.mockResolvedValue({ date: DAY, value: 0 });
		store.bump(ID, DAY, -1);
		await vi.advanceTimersByTimeAsync(800);
		expect(countOf(store)).toBeUndefined();
	});
});

describe('the two doors cannot interleave into a double count', () => {
	it('folds an un-flushed tap into a wholesale edit instead of sending both', async () => {
		const store = await freshStore({ [DAY]: 1 });
		store.bump(ID, DAY, 1); // queued, not yet sent
		store.setCount(ID, DAY, 10); // an absolute edit of the same day

		await vi.advanceTimersByTimeAsync(800);
		// The blob was built from the cache the tap already moved, so sending the
		// delta as well would count it twice.
		expect(h.logTracker).not.toHaveBeenCalled();
		expect(h.updateTracker).toHaveBeenCalledTimes(1);
		expect(h.updateTracker).toHaveBeenCalledWith(ID, { data: { counts: { [DAY]: 10 } } });
	});

	it('waits for a delta already on the wire before writing the blob', async () => {
		const store = await freshStore({ [DAY]: 1 });
		const order: string[] = [];
		let release: (v: { date: string; value: number }) => void = () => {};
		h.logTracker.mockImplementation(() => {
			order.push('log');
			return new Promise((r) => (release = r));
		});
		h.updateTracker.mockImplementation(async () => {
			order.push('update');
			return tracker();
		});

		store.bump(ID, DAY, 1);
		await vi.advanceTimersByTimeAsync(800); // the delta goes out and hangs
		expect(order).toEqual(['log']);

		store.setCount(ID, DAY, 10);
		await vi.advanceTimersByTimeAsync(800);
		// Still nothing: a blob written now would be overtaken by the delta and
		// counted a second time.
		expect(order).toEqual(['log']);

		release({ date: DAY, value: 2 });
		await vi.advanceTimersByTimeAsync(0);
		expect(order).toEqual(['log', 'update']);
	});

	it('folds a tap that lands AFTER a wholesale edit was queued', async () => {
		// The mirror of the case above, and the one that was wrong: the edit
		// schedules a blob, the tap moves the cache the blob will be built from,
		// and sending the delta as well put the server a full tap ahead of the
		// truth (11 on screen, 12 stored — then adopted back so the UI agreed).
		const store = await freshStore({ [DAY]: 1 });
		store.setCount(ID, DAY, 10);
		await vi.advanceTimersByTimeAsync(100);
		store.bump(ID, DAY, 1);
		expect(countOf(store)).toBe(11);

		await vi.advanceTimersByTimeAsync(2000);
		expect(h.logTracker).not.toHaveBeenCalled();
		expect(h.updateTracker).toHaveBeenCalledTimes(1);
		expect(h.updateTracker).toHaveBeenCalledWith(ID, { data: { counts: { [DAY]: 11 } } });
		expect(countOf(store)).toBe(11);
	});

	it('still sends a tap that arrives after the blob was built', async () => {
		// The drop must not overreach: this tap is NOT in the snapshot that just
		// went out, so it is the delta's job after all.
		const store = await freshStore({ [DAY]: 1 });
		store.setCount(ID, DAY, 10);
		await vi.advanceTimersByTimeAsync(800);
		expect(h.updateTracker).toHaveBeenCalledTimes(1);

		store.bump(ID, DAY, 1);
		await vi.advanceTimersByTimeAsync(800);
		expect(h.logTracker).toHaveBeenCalledWith(ID, { date: DAY, delta: 1 });
	});

	it('leaves absolute edits on the wholesale door', async () => {
		const store = await freshStore({ [DAY]: 3 });
		store.setCount(ID, DAY, 8);
		await vi.advanceTimersByTimeAsync(800);
		expect(h.logTracker).not.toHaveBeenCalled();
		expect(h.updateTracker).toHaveBeenCalledWith(ID, { data: { counts: { [DAY]: 8 } } });
	});
});

describe('when a flush fails', () => {
	it('re-reads rather than keeping a guess about a write that never happened', async () => {
		const store = await freshStore({ [DAY]: 1 });
		h.logTracker.mockRejectedValue(new Error('offline'));
		h.getTracker.mockResolvedValue(tracker({ [DAY]: 5 }));

		store.bump(ID, DAY, 1);
		expect(countOf(store)).toBe(2);

		await vi.advanceTimersByTimeAsync(800);
		await vi.advanceTimersByTimeAsync(0);
		expect(countOf(store)).toBe(5);
	});

	it('keeps the optimistic count when there is nothing to re-read from', async () => {
		const store = await freshStore({ [DAY]: 1 });
		h.logTracker.mockRejectedValue(new Error('offline'));
		h.getTracker.mockRejectedValue(new ServerRequiredError());

		store.bump(ID, DAY, 1);
		await vi.advanceTimersByTimeAsync(800);
		await vi.advanceTimersByTimeAsync(0);
		expect(countOf(store)).toBe(2);
	});
});
