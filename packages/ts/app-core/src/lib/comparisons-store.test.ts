import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComparisonSeriesResponse, TrackerComparison } from '@pendi/types';
// The REAL error the client throws for a non-OK response, so what these tests
// hand the store carries `status` and all, rather than a stand-in that happens to
// satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';
// The real reader the rebind toast uses, so the sentence asserted below is the
// one a person actually gets rather than one this test decided was likely.
import { errorMessage } from './error-message.js';

/**
 * The tracker comparison STORE, at the one seam where a cached row meets a server
 * that no longer has it. (`comparisons.test.ts` next door is about the pure
 * readings in `comparison-view.ts` and never loads this singleton.)
 *
 * The API answers a plain 404 for a comparison that was deleted, one the caller
 * was never in, one they left, and one whose friendship has lapsed — the same
 * answer for all of them, so an id cannot be used to probe for one. Everything
 * else that can reject is a FAILURE and must stay uncached.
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
			vi.fn<(id: string, input: unknown) => Promise<TrackerComparison>>(),
		getTrackerComparisonSeries:
			vi.fn<
				(id: string, from: string, to: string, tz: number) => Promise<ComparisonSeriesResponse>
			>(),
		updateTrackerComparison: vi.fn<(id: string, patch: unknown) => Promise<TrackerComparison>>(),
		deleteTrackerComparison: vi.fn<(id: string) => Promise<void>>(),
		connectLive: vi.fn<() => void>(),
		/** Whatever the store subscribed to, by event type — so a test can put the
		 *  real event on the wire instead of calling the handler it wishes existed. */
		live: new Map<string, (ev: { type: string; comparisonId: string }) => void>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getTrackerComparison: (id: string) => h.getTrackerComparison(id),
		listTrackerComparisons: () => h.listTrackerComparisons(),
		bindTrackerComparisonTracker: (id: string, input: unknown) =>
			h.bindTrackerComparisonTracker(id, input),
		getTrackerComparisonSeries: (id: string, from: string, to: string, tz: number) =>
			h.getTrackerComparisonSeries(id, from, to, tz),
		updateTrackerComparison: (id: string, patch: unknown) => h.updateTrackerComparison(id, patch),
		deleteTrackerComparison: (id: string) => h.deleteTrackerComparison(id)
	}
}));

vi.mock('./auth.svelte.js', () => ({ auth: { user: { id: 'u1' } } }));

// Stubbed, because the real module opens an SSE stream — but the stub KEEPS what
// was subscribed to, keyed by event type, so a test can put the actual event on
// the wire. A no-op stub makes this store's whole live path unreachable.
vi.mock('./live.js', () => ({
	connectLive: () => h.connectLive(),
	onLive: (type: string, handler: (ev: { type: string; comparisonId: string }) => void) => {
		h.live.set(type, handler);
		return () => h.live.delete(type);
	}
}));
vi.mock('svelte-sonner', () => ({ toast: Object.assign(() => {}, { success: () => {} }) }));

const ID = 'c1';
const FROM = '2026-07-13';
const TO = '2026-08-11';

const comparison = (): TrackerComparison => ({
	id: ID,
	scope: 'friend',
	owner: 'u1',
	name: 'Steps',
	unit: 'steps',
	createdAt: '2026-08-01T00:00:00.000Z',
	members: []
});

const series = (total = 100): ComparisonSeriesResponse => ({
	comparison: comparison(),
	from: FROM,
	to: TO,
	series: [
		{
			userId: 'u1',
			counts: { [TO]: total },
			typical: total,
			total,
			aboveAxis: false
		}
	],
	band: {
		center: total,
		low: total,
		high: total,
		axisMax: total * 2,
		hasOutliers: false,
		axis: 'value'
	},
	outlierPoints: []
});

/** A fresh module per test — the store is a singleton holding its own caches. */
async function freshStore() {
	vi.resetModules();
	const { comparisons } = await import('./comparisons.svelte.js');
	return comparisons;
}

/** A promise this test controls, so the IN-FLIGHT window can be asserted rather
 *  than inferred — the `media-comparisons.test.ts` helper, same shape. */
function deferred<T>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

beforeEach(() => {
	vi.clearAllMocks();
	h.live.clear();
	h.getTrackerComparison.mockResolvedValue(comparison());
	h.listTrackerComparisons.mockResolvedValue([]);
	h.getTrackerComparisonSeries.mockResolvedValue(series());
});

describe('reading one comparison', () => {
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

	/** The retry is what proves the entry stayed uncached: `#inflight` clears only
	 *  in the `finally`, and a cached answer would short-circuit `get` before it
	 *  asked again. */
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

	/** Holds `isGone` to the ONE status it names. Widen it to any 4xx and a person
	 *  still in a comparison is told it ended — 400 is not hypothetical here, the
	 *  service answering one for a bind on an unanswered invitation. */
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
 * **A refusal is not a disappearance.** The service refuses `bind` for a member
 * who has not answered their invitation with a 400; this store settles a cached
 * row to `null` only for a 404. If a refusal ever settled the row, the page would
 * answer an unanswered invitation by claiming the comparison had ended.
 *
 * What keeps that true is that `bind` does not catch at all — a `bind` that grew
 * a `catch` and settled the row from it fails the first test here.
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

	it('carries the API sentence to the surface instead of the generic fallback', () => {
		expect(errorMessage(refusal(), "Couldn't change that just now.")).toBe(
			'Accept the invitation first — the same tracker can come with it.'
		);
	});
});

/**
 * `series()` answers `undefined` while a read is in flight AND after one has
 * failed, and both surfaces branch on that single value — so without a second
 * signal a failed window holds the loading skeleton for the rest of the session.
 * The invariant both surfaces read `seriesSettled` by: **a settled window with no
 * cached answer means that read failed.**
 */
describe('the chart read', () => {
	it('settles with the payload when the server has it, and asks once', async () => {
		const store = await freshStore();

		expect(store.series(ID, FROM, TO)).toBeUndefined();
		expect(store.seriesSettled(ID, FROM, TO)).toBe(false);

		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));
		expect(store.seriesSettled(ID, FROM, TO)).toBe(true);

		store.series(ID, FROM, TO);
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(1);
	});

	it('settles without an answer when the read fails, which is how a surface tells it from loading', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));

		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(store.series(ID, FROM, TO)).toBeUndefined();
	});

	it('does not re-fire on a later read of the same failed window', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));

		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		store.series(ID, FROM, TO);
		store.series(ID, FROM, TO);
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(1);
	});

	it('caches null for a ServerRequiredError, and only for that', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new ServerRequiredError('local'));

		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(store.series(ID, FROM, TO)).toBeNull();
	});

	it('reconciles against the list when the window 404s, rather than only reporting a failure', async () => {
		const store = await freshStore();
		await vi.waitFor(() => expect(store.get(ID)?.name).toBe('Steps'));

		h.getTrackerComparisonSeries.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /tracker-comparisons/c1/series')
		);
		store.series(ID, FROM, TO);

		// The list no longer carries it, so the comparison is forgotten and the
		// page can say the true thing.
		await vi.waitFor(() => expect(store.get(ID)).toBeNull());
		expect(h.listTrackerComparisons).toHaveBeenCalled();
	});

	it('leaves a comparison the list still carries standing', async () => {
		const store = await freshStore();
		h.listTrackerComparisons.mockResolvedValue([comparison()]);
		await vi.waitFor(() => expect(store.get(ID)?.name).toBe('Steps'));

		h.getTrackerComparisonSeries.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /tracker-comparisons/c1/series')
		);
		store.series(ID, FROM, TO);

		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		await vi.waitFor(() => expect(h.listTrackerComparisons).toHaveBeenCalled());
		expect(store.get(ID)?.name).toBe('Steps');
		expect(store.series(ID, FROM, TO)).toBeUndefined();
	});

	it('lets a write restart a failed window', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));

		h.updateTrackerComparison.mockResolvedValue(comparison());
		h.getTrackerComparisonSeries.mockResolvedValue(series());
		await store.update(ID, { name: 'Paces' });

		expect(store.seriesSettled(ID, FROM, TO)).toBe(false);
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);
	});
});

describe('retrySeries', () => {
	it('stays settled for the whole of a retry', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));

		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValue(d.promise);
		const inFlight = store.retrySeries(ID);

		expect(store.seriesSettled(ID, FROM, TO)).toBe(true);
		expect(store.series(ID, FROM, TO)).toBeUndefined();

		d.resolve(series(7));
		await inFlight;
		// The notice goes away because there is data now, not because the marker
		// was taken away from under it.
		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(7);
		expect(store.seriesSettled(ID, FROM, TO)).toBe(true);
	});

	it('leaves the notice standing when the retry fails too', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));

		await store.retrySeries(ID);
		expect(store.seriesSettled(ID, FROM, TO)).toBe(true);
		expect(store.series(ID, FROM, TO)).toBeUndefined();
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);
	});

	/** It re-asks the server, unlike a plain read of a settled failure — the
	 *  whole point of the button. */
	it('actually re-asks the server', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(1);

		h.getTrackerComparisonSeries.mockResolvedValue(series());
		await store.retrySeries(ID);
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);
		expect(store.series(ID, FROM, TO)).not.toBeUndefined();
	});

	it('retries every window the comparison has settled, not just one', async () => {
		const store = await freshStore();
		const OTHER_FROM = '2026-07-29';
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		store.series(ID, OTHER_FROM, TO);
		await vi.waitFor(() => {
			expect(store.seriesSettled(ID, FROM, TO)).toBe(true);
			expect(store.seriesSettled(ID, OTHER_FROM, TO)).toBe(true);
		});
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);

		h.getTrackerComparisonSeries.mockResolvedValue(series());
		await store.retrySeries(ID);
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(4);
		expect(store.series(ID, FROM, TO)).not.toBeUndefined();
		expect(store.series(ID, OTHER_FROM, TO)).not.toBeUndefined();
	});

	it('keeps a good answer through a retry, so a healthy window never reads as failed', async () => {
		const store = await freshStore();
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));

		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValue(d.promise);
		const inFlight = store.retrySeries(ID);

		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100);
		expect(store.seriesSettled(ID, FROM, TO)).toBe(true);

		d.resolve(series(42));
		await inFlight;
		// Replaced when its replacement lands, never blanked in between.
		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(42);
	});

	it('drops an answer whose generation moved on while it was in flight', async () => {
		const store = await freshStore();
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));

		// The replacement fails DELIBERATELY: one that succeeded would overwrite the
		// stale write a moment later, and the assertion could no longer see whether it
		// happened.
		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValueOnce(d.promise);
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		const first = store.retrySeries(ID);

		// Retry #2 moves the generation out from under it.
		await store.retrySeries(ID);

		d.resolve(series(9999));
		await first;
		await vi.waitFor(() => expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(3));

		// The numbers the person had before the retries. `9999` here means the
		// superseded attempt wrote back.
		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100);
	});

	it('re-issues a window still on its first read when a retry condemns it', async () => {
		const store = await freshStore();
		const OTHER_FROM = '2026-07-29';

		// The fortnight hangs; the chart's window fails fast and settles, which is
		// what puts the notice and its button on screen.
		const slow = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockImplementation((_id, from) =>
			from === OTHER_FROM ? slow.promise : Promise.reject(new TypeError('Failed to fetch'))
		);
		store.series(ID, FROM, TO);
		store.series(ID, OTHER_FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(store.seriesSettled(ID, OTHER_FROM, TO)).toBe(false);

		h.getTrackerComparisonSeries.mockResolvedValue(series(7));
		await store.retrySeries(ID);

		// The condemned first read comes back, is discarded, and the replacement
		// the bump owed it goes out.
		slow.resolve(series(1));

		// Through the marker and the count, never `series()`: that accessor FETCHES on
		// a miss, so polling it would issue the very replacement this test is asking
		// whether the store issued. The real surface has no such second chance — its
		// `$derived` last re-ran while the doomed read was in flight, and a discarded
		// read writes nothing reactive to wake it again.
		await vi.waitFor(() => expect(store.seriesSettled(ID, OTHER_FROM, TO)).toBe(true));
		// The failed window, the condemned window, the retry, and the replacement.
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(4);
		expect(store.series(ID, OTHER_FROM, TO)?.series[0].total).toBe(7);
	});
});

/**
 * Every path that moves a comparison past what we hold for it goes through
 * `#bumpGen`, and a bump condemns any read already out for it. Three of the four
 * owe that read a replacement; `#forget` owes it nothing, and must not leave a
 * marker behind either.
 */
describe('a bump owes an in-flight read a replacement', () => {
	it('sends a replacement after a write supersedes a read in flight, unasked', async () => {
		const store = await freshStore();
		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValueOnce(d.promise);
		store.series(ID, FROM, TO);
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(1);

		h.updateTrackerComparison.mockResolvedValue(comparison());
		h.getTrackerComparisonSeries.mockResolvedValue(series(42));
		await store.update(ID, { name: 'Paces' });
		expect(store.seriesSettled(ID, FROM, TO)).toBe(false);

		d.resolve(series(9999));

		// Through the marker and the count, never `series()`: that accessor FETCHES on
		// a miss, so polling it would issue the very replacement this test is asking
		// whether the store issued, and pass either way.
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);
		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(42);
	});

	it('queues nothing, and settles nothing, for a comparison forgotten mid-read', async () => {
		const store = await freshStore();
		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValueOnce(d.promise);
		store.series(ID, FROM, TO);

		h.deleteTrackerComparison.mockResolvedValue(undefined);
		await store.remove(ID);

		d.resolve(series());
		await vi.waitFor(() => expect(store.get(ID)).toBeNull());
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(1);
		// Not settled: the read was superseded, not failed, and there is nothing
		// here to have failed about.
		expect(store.seriesSettled(ID, FROM, TO)).toBe(false);
	});

	it('clears a settled failure when the comparison is forgotten', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));

		h.deleteTrackerComparison.mockResolvedValue(undefined);
		await store.remove(ID);
		expect(store.seriesSettled(ID, FROM, TO)).toBe(false);

		// And the next read of that window actually goes out.
		h.getTrackerComparisonSeries.mockResolvedValue(series());
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2));
	});
});

/**
 * The receiving end of `comparison.changed`, which is coarse by design — so the
 * response covers both halves: the open windows now, undebounced, and the entity
 * behind a debounce.
 */
describe('the live event', () => {
	/**
	 * Put the event on the wire and let its own debounce run out inside THIS test.
	 *
	 * `#onChanged` schedules a 400ms entity re-read, and a test that fires and then
	 * ends leaves that timer armed on the REAL clock — it lands inside whichever
	 * test is running 400ms later, calling the SHARED mocks and counting against
	 * that test's assertions. `vi.clearAllMocks()` cannot help: the call arrives
	 * after it.
	 *
	 * Fake timers wrap the FIRING and nothing else, because `freshStore` re-imports
	 * the store and doing that under fake timers makes the test depend on how much
	 * of that work the runner schedules as a macrotask.
	 */
	async function fireAndDrain(): Promise<void> {
		vi.useFakeTimers();
		try {
			h.live.get('comparison.changed')?.({ type: 'comparison.changed', comparisonId: ID });
			await vi.advanceTimersByTimeAsync(500);
		} finally {
			vi.useRealTimers();
		}
	}

	it('subscribes to this feature’s own event', async () => {
		const store = await freshStore();
		store.start();
		expect([...h.live.keys()]).toEqual(['comparison.changed']);
		expect(h.connectLive).toHaveBeenCalledTimes(1);
	});

	it('opens the wiring once, however many surfaces ask', async () => {
		const store = await freshStore();
		store.start();
		store.start();
		expect(h.connectLive).toHaveBeenCalledTimes(1);
	});

	it('reconciles the comparison itself, coalescing a burst into one read', async () => {
		const store = await freshStore();
		store.start();
		await vi.waitFor(() => expect(store.get(ID)?.name).toBe('Steps'));
		expect(h.getTrackerComparison).toHaveBeenCalledTimes(1);

		vi.useFakeTimers();
		try {
			const fire = () =>
				h.live.get('comparison.changed')?.({ type: 'comparison.changed', comparisonId: ID });
			fire();
			fire();
			fire();
			expect(h.getTrackerComparison).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(500);
		} finally {
			vi.useRealTimers();
		}
		await vi.waitFor(() => expect(h.getTrackerComparison).toHaveBeenCalledTimes(2));
	});

	it('falls back to the list when the comparison can no longer be read', async () => {
		const store = await freshStore();
		store.start();
		await vi.waitFor(() => expect(store.get(ID)?.name).toBe('Steps'));

		h.getTrackerComparison.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /tracker-comparisons/c1')
		);
		await fireAndDrain();

		await vi.waitFor(() => expect(store.get(ID)).toBeNull());
		expect(h.listTrackerComparisons).toHaveBeenCalled();
	});

	it('refetches an open window, keeping the old numbers until the new ones land', async () => {
		const store = await freshStore();
		store.start();
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));

		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValue(d.promise);
		await fireAndDrain();
		// Mid-flight: still the numbers the person was reading a moment ago.
		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100);

		d.resolve(series(42));
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(42));
	});

	it('restarts a window whose read had failed', async () => {
		const store = await freshStore();
		store.start();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));

		h.getTrackerComparisonSeries.mockResolvedValue(series(42));
		await fireAndDrain();
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(42));
	});

	it('queues a second event that arrives while the first refetch is still out', async () => {
		const store = await freshStore();
		store.start();
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));

		// Two people log within a second. The first event's refetch goes out and
		// hangs; the second lands on top of it.
		const d = deferred<ComparisonSeriesResponse>();
		h.getTrackerComparisonSeries.mockReturnValueOnce(d.promise);
		await fireAndDrain();
		await fireAndDrain();
		// The second asked for nothing new — it was queued behind the first.
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);

		// The first refetch answers with what it read BEFORE the second log, and
		// the queued run replaces it with the state that log announced.
		h.getTrackerComparisonSeries.mockResolvedValue(series(42));
		d.resolve(series(7));
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(42));
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(3);
	});

	it('asks for no window when none is held', async () => {
		const store = await freshStore();
		store.start();
		await fireAndDrain();
		expect(h.getTrackerComparisonSeries).not.toHaveBeenCalled();
	});
});
