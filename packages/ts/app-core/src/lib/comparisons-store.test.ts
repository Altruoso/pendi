import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackerComparison } from '@pendi/types';
// The REAL error the client throws for a non-OK response, so what these tests
// hand the store is the shape the store will actually meet — `status` and all —
// rather than a stand-in that happens to satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';
// The real reader the rebind toast uses, so the sentence asserted below is the
// one a person actually gets rather than one this test decided was likely.
import { errorMessage } from './error-message.js';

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
		listTrackerComparisons: vi.fn<() => Promise<TrackerComparison[]>>(),
		bindTrackerComparisonTracker:
			vi.fn<(id: string, input: unknown) => Promise<TrackerComparison>>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getTrackerComparison: (id: string) => h.getTrackerComparison(id),
		listTrackerComparisons: () => h.listTrackerComparisons(),
		bindTrackerComparisonTracker: (id: string, input: unknown) =>
			h.bindTrackerComparisonTracker(id, input)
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

	/**
	 * **404 and nothing adjacent to it.** The 4xx neighbours are refusals — the
	 * server declining to do a thing — and a refusal says nothing about whether
	 * the comparison exists. 400 is no longer hypothetical on this feature: the
	 * service answers one for a bind attempted on an invitation nobody has
	 * answered yet, so the status now travels these same paths with a live
	 * meaning of its own.
	 *
	 * This is the test that holds `isGone` to the single status it names; widen
	 * it to any 4xx and a person still in a comparison is told it ended.
	 */
	it('leaves a 400 uncached — a refusal is not a disappearance', async () => {
		const store = await freshStore();
		h.getTrackerComparison.mockRejectedValue(
			new PendiApiError(400, 'Pendi API 400 Bad Request for /tracker-comparisons/c1')
		);

		store.get(ID);
		await vi.waitFor(() => {
			expect(store.get(ID)).toBeUndefined();
			expect(h.getTrackerComparison).toHaveBeenCalledTimes(2);
		});
	});
});

/**
 * **A refusal is not a disappearance** — the one seam where the API's guard on
 * `bind` meets this store's reading of statuses, and neither side can see it
 * alone.
 *
 * The service refuses `bind` for a member who has not answered their invitation
 * yet, with a 400. This store settles a cached row to `null` for a 404. Those
 * are two different numbers on purpose: `null` here is the page saying "Not here
 * anymore", and a comparison somebody was just refused a bind on is very much
 * still there — they have an invitation open on it. If a refusal ever settled
 * the row, the page would answer an unanswered invitation by claiming the whole
 * comparison had ended.
 *
 * What keeps that true is that `bind` does not catch at all: the rejection goes
 * straight to the caller and no cache is touched on the way. That is the
 * property pinned here — a `bind` that grew a `catch` and settled the row from
 * it fails the first test. (The 400 never reaches `isGone`, so this pair says
 * nothing about that predicate's breadth; the read-path test above is what holds
 * `isGone` to 404 alone.)
 */
describe('a bind the server refuses', () => {
	const refusal = () =>
		new PendiApiError(400, 'Pendi API 400 Bad Request for /tracker-comparisons/c1/tracker', {
			detail: 'Accept the invitation first — the same tracker can come with it.'
		});

	it('leaves the comparison standing rather than settling it as gone', async () => {
		const store = await freshStore();
		await vi.waitFor(() => expect(store.get(ID)?.name).toBe('Steps'));

		h.bindTrackerComparisonTracker.mockRejectedValue(refusal());
		await expect(store.bind(ID, { trackerId: 't1' })).rejects.toMatchObject({ status: 400 });

		// Still the row, not `null` and not a re-opened loader: the refusal said
		// something about this act, nothing about whether the comparison exists.
		expect(store.get(ID)?.name).toBe('Steps');
	});

	/** And the refusal reaches the person as the sentence the API wrote for them.
	 *  `comparison.svelte`'s rebind toast reads through `errorMessage`, so a 400
	 *  carrying a reason shows the reason — the fallback ("Couldn't change that
	 *  just now.") would frame a standing invitation as a transient glitch. */
	it('carries the API sentence to the surface instead of the generic fallback', () => {
		expect(errorMessage(refusal(), "Couldn't change that just now.")).toBe(
			'Accept the invitation first — the same tracker can come with it.'
		);
	});
});
