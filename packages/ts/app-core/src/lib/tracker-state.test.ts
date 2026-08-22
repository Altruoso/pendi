import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tracker } from '@pendi/types';
// The REAL error the client throws for a non-OK response, `status` and all,
// rather than a stand-in that happens to satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';

/**
 * `trackerState.resolve` at the seam where a widget's stored tracker id meets a
 * server that no longer has it.
 *
 * The Tracker widget is the ONE caller that tells the three answers apart —
 * `undefined` draws a pulsing placeholder, `null` the tappable "Set up a
 * tracker" invitation — so the distinction is pinned here, on the store that
 * decides it, rather than on the render. A 404 is deleted; everything else that
 * can reject is a FAILURE and must stay uncached, because caching `null` for a
 * 5xx or a lost connection blanks a heatmap whose tracker is perfectly fine.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton deps are
 * mocked.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getTracker: vi.fn<(id: string) => Promise<Tracker | null>>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: { getTracker: (id: string) => h.getTracker(id) }
}));

const ID = 'tr1';

const tracker = (): Tracker =>
	({
		id: ID,
		name: 'Water',
		source: 'manual',
		createdAt: '2026-08-01T00:00:00.000Z',
		data: { counts: {} }
	}) as Tracker;

/** A fresh module per test — `trackerState` is a singleton holding its own cache. */
async function freshStore() {
	vi.resetModules();
	const { trackerState } = await import('./tracker-state.svelte.js');
	return trackerState;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getTracker.mockResolvedValue(tracker());
});

describe('resolving one tracker', () => {
	it('settles with the tracker when the server has it, and asks once', async () => {
		const store = await freshStore();

		expect(store.resolve(ID)).toBeUndefined();
		await vi.waitFor(() => expect(store.resolve(ID)?.name).toBe('Water'));

		store.resolve(ID);
		expect(h.getTracker).toHaveBeenCalledTimes(1);
	});

	it('settles as null for a 404, so a deleted tracker is not re-read forever', async () => {
		const store = await freshStore();
		h.getTracker.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /tracker/tr1', {
				detail: 'Tracker not found'
			})
		);

		store.resolve(ID);
		await vi.waitFor(() => expect(store.resolve(ID)).toBeNull());

		// And that is the ANSWER, not a gap: re-reading it asks nobody.
		store.resolve(ID);
		expect(h.getTracker).toHaveBeenCalledTimes(1);
	});

	/**
	 * What a fix keyed on the error CLASS rather than on its status gets wrong: a
	 * 5xx is the same `PendiApiError` as the 404 above.
	 *
	 * The second CALL is what proves the entry stayed uncached — a cached answer
	 * short-circuits `resolve` before it asks again.
	 */
	it('leaves a 5xx uncached, so a later read retries instead of blanking the widget', async () => {
		const store = await freshStore();
		h.getTracker.mockRejectedValue(
			new PendiApiError(503, 'Pendi API 503 Service Unavailable for /tracker/tr1')
		);

		store.resolve(ID);
		await vi.waitFor(() => {
			expect(store.resolve(ID)).toBeUndefined();
			expect(h.getTracker).toHaveBeenCalledTimes(2);
		});
	});

	/** The shape a failed `fetch` really throws, which carries no status at all. */
	it('leaves a network failure uncached', async () => {
		const store = await freshStore();
		h.getTracker.mockRejectedValue(new TypeError('Failed to fetch'));

		store.resolve(ID);
		await vi.waitFor(() => {
			expect(store.resolve(ID)).toBeUndefined();
			expect(h.getTracker).toHaveBeenCalledTimes(2);
		});
	});
});
