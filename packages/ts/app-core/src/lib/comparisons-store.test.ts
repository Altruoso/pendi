import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackerComparison } from '@pendi/types';
// The REAL error the client throws for a non-OK response, so what these tests
// hand the store is the shape the store will actually meet — `status` and all —
// rather than a stand-in that happens to satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';

/**
 * The tracker comparison STORE, at the one seam where a cached row meets a
 * server that no longer has it. (`comparisons.test.ts` next door is about
 * `comparison-view.ts` — the pure readings over a comparison — and never loads
 * this singleton.)
 *
 * `/social/compare/<id>` draws a loader for `undefined` and "Not here anymore"
 * for `null`, so which of the two this store settles on IS what a person who
 * stepped out of a comparison, or whose comparison was ended, is told when they
 * open the page again. The API answers a plain 404 for a comparison that was
 * deleted, one the caller was never in, one they left, and one whose friendship
 * has lapsed — the same answer for all of them on purpose, so an id cannot be
 * used to probe for one.
 *
 * Everything else that can reject is a FAILURE and must stay uncached: a
 * comparison somebody is still in must never be reported as ended because a
 * request timed out.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton deps are
 * mocked — the `media-comparisons.test.ts` pattern.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getTrackerComparison: vi.fn<(id: string) => Promise<TrackerComparison>>(),
		listTrackerComparisons: vi.fn<() => Promise<TrackerComparison[]>>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getTrackerComparison: (id: string) => h.getTrackerComparison(id),
		listTrackerComparisons: () => h.listTrackerComparisons()
	}
}));

vi.mock('./auth.svelte.js', () => ({ auth: { user: { id: 'u1' } } }));
vi.mock('./live.js', () => ({ connectLive: () => {}, onLive: () => () => {} }));
vi.mock('svelte-sonner', () => ({ toast: Object.assign(() => {}, { success: () => {} }) }));

const ID = 'c1';

const comparison = (): TrackerComparison => ({
	id: ID,
	scope: 'friend',
	owner: 'u1',
	name: 'Steps',
	unit: 'steps',
	createdAt: '2026-08-01T00:00:00.000Z',
	members: []
});

/** A fresh module per test — the store is a singleton holding its own caches. */
async function freshStore() {
	vi.resetModules();
	const { comparisons } = await import('./comparisons.svelte.js');
	return comparisons;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getTrackerComparison.mockResolvedValue(comparison());
	h.listTrackerComparisons.mockResolvedValue([]);
});

describe('reading one comparison', () => {
	/** The third state, and the one that makes the other two mean something: the
	 *  same call that answers `null` for a 404 and stays `undefined` on a failure
	 *  does hand back the row when the server has it. */
	it('settles with the comparison when the server has it, and asks once', async () => {
		const store = await freshStore();

		expect(store.get(ID)).toBeUndefined();
		await vi.waitFor(() => expect(store.get(ID)?.name).toBe('Steps'));

		store.get(ID);
		expect(h.getTrackerComparison).toHaveBeenCalledTimes(1);
	});

	it('settles as null for a 404, so the page can say it is not here any more', async () => {
		const store = await freshStore();
		h.getTrackerComparison.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /tracker-comparisons/c1', {
				detail: 'No such comparison'
			})
		);

		store.get(ID);
		await vi.waitFor(() => expect(store.get(ID)).toBeNull());

		// And that is the ANSWER, not a gap: re-reading it asks nobody.
		store.get(ID);
		expect(h.getTrackerComparison).toHaveBeenCalledTimes(1);
	});

	/**
	 * The other half of the same rule, and the one a fix keyed on the error CLASS
	 * rather than on its status would get wrong: a 5xx is the same
	 * `PendiApiError`, and it means the read failed, not that the comparison
	 * ended.
	 *
	 * The retry is what proves the entry stayed uncached. `#inflight` is only
	 * cleared in the `finally`, so a second request cannot go out until the first
	 * has settled — and a cached answer would short-circuit `get` before it ever
	 * asked again.
	 */
	it('leaves a 5xx uncached, so a later read retries instead of reporting it gone', async () => {
		const store = await freshStore();
		h.getTrackerComparison.mockRejectedValue(
			new PendiApiError(503, 'Pendi API 503 Service Unavailable for /tracker-comparisons/c1')
		);

		store.get(ID);
		await vi.waitFor(() => {
			expect(store.get(ID)).toBeUndefined();
			expect(h.getTrackerComparison).toHaveBeenCalledTimes(2);
		});
	});

	/** Offline is not gone either. This is the shape a failed `fetch` actually
	 *  throws, and it carries no status at all. */
	it('leaves a network failure uncached', async () => {
		const store = await freshStore();
		h.getTrackerComparison.mockRejectedValue(new TypeError('Failed to fetch'));

		store.get(ID);
		await vi.waitFor(() => {
			expect(store.get(ID)).toBeUndefined();
			expect(h.getTrackerComparison).toHaveBeenCalledTimes(2);
		});
	});
});
