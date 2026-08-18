import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComparisonSeriesResponse, TrackerComparison } from '@pendi/types';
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

// The live module opens a real SSE stream, so it is stubbed — but the stub KEEPS
// what was subscribed to, keyed by event type, so the tests below can put the
// actual event on the wire. A no-op stub made this store's whole live path
// unreachable from a test, which is how `#onChanged` came to carry an untested
// claim while its media twin was pinned.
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

/**
 * The CHART's read, and the marker that lets a surface say which of three
 * things is true about an empty chart.
 *
 * `series()` answers `undefined` while a read is in flight AND after one has
 * failed, and both surfaces that draw this chart branch on that single value —
 * so a failed window held the loading skeleton for the rest of the session,
 * re-firing a dead endpoint on every re-render behind it. `seriesSettled` is the
 * same distinction `#progressSettled` draws next door, for the same reason, and
 * the invariant both surfaces read it by is: **a settled window with no cached
 * answer means that read failed.**
 */
describe('the chart read', () => {
	/**
	 * The SUCCESS case, and it is the one that makes every failure case below
	 * mean something. Delete the write in `#fetchSeries` and every other test
	 * here still passes, because each of them asserts on a read that failed —
	 * while the chart would hold its skeleton forever over a comparison that is
	 * perfectly healthy, which is the same defect arrived at from the far side.
	 */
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

	/** The regression the marker exists for. Without it every re-render behind
	 *  the skeleton asked again, so a dead endpoint was hit for as long as the
	 *  page stayed open — and the person saw the same pulse throughout. */
	it('does not re-fire on a later read of the same failed window', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new TypeError('Failed to fetch'));

		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		store.series(ID, FROM, TO);
		store.series(ID, FROM, TO);
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(1);
	});

	/**
	 * A mode with no comparison backend is a settled "there is nothing to draw",
	 * and the surfaces read `null` as exactly that — they draw nothing at all,
	 * neither a chart nor a failure notice.
	 *
	 * It is NOT the answer for a 404, and the two must stay apart: `null` tells
	 * this chart there were no logs in the window, which is a different statement
	 * from the comparison being gone.
	 */
	it('caches null for a ServerRequiredError, and only for that', async () => {
		const store = await freshStore();
		h.getTrackerComparisonSeries.mockRejectedValue(new ServerRequiredError('local'));

		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(store.series(ID, FROM, TO)).toBeNull();
	});

	/**
	 * A 404 on the SERIES means the same three things a 404 on the entity means —
	 * deleted, declined, left, or a friendship that lapsed — and the entity cache
	 * can be older than any of them, because nothing re-reads it without a live
	 * event. So the store asks the list, which is authoritative about what the
	 * viewer is still in, and the page ends up saying "Not here anymore" instead
	 * of blaming the chart for a comparison that is not there to draw.
	 */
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

	/** And the reconcile is not a claim that it is gone. A window that 404s for a
	 *  comparison the list still carries leaves it exactly where it was — only
	 *  the chart failed, and that is all the surface is told. */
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

	/**
	 * The mirror of the "does not re-fire" rule, and why the clear belongs in
	 * `#invalidateSeries`: `update`, `accept` and `bind` all change what the
	 * chart shows and none of them reads a window, so dropping the marker is what
	 * turns their invalidation into the next read.
	 */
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
	/**
	 * **The marker STAYS for the whole of a retry**, and that one line is the
	 * difference from `#invalidateSeries`. The failure notice — and the button
	 * being pressed, carrying its own `disabled` and its "Checking…" — is drawn
	 * from `seriesSettled`, so clearing it would unmount both the instant the
	 * retry began and hand the person a blank for the whole failure latency:
	 * exactly the silent blank the notice exists to end, re-created inside the
	 * retry.
	 *
	 * Asserted MID-FLIGHT, because that is the only window it can be wrong in.
	 */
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

	/** And when the retry fails too, the notice simply stays: the marker never
	 *  left, so the sentence and its button are still there to press again. The
	 *  caller's own busy flag is what flips the label back. */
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

	/**
	 * **Every window at once, and that is the reason it takes the comparison
	 * rather than one window.** A surface draws two of them side by side — the
	 * Today rows read a fixed fortnight while Looking back reads whichever window
	 * the control is on — and both fail together when the network does. A retry
	 * that fixed only the one under the button would leave the other half of the
	 * page blank with nothing left to ask again.
	 */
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

	/**
	 * A window that SUCCEEDED keeps its answer through the retry.
	 *
	 * The button retries both reads, so this is also pressed when one window is
	 * fine and the other is what failed — and there the cached answer is good.
	 * Dropping it would make `series()` undefined for the length of the round
	 * trip, which a surface reading the invariant above can only take as that
	 * read having failed: a healthy chart replaced by a failure notice, caused by
	 * a deletion rather than by anything the server said.
	 */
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

	/**
	 * **A superseded answer must not land, and the generation bump is the only
	 * thing stopping it.**
	 *
	 * The person: taps retry, the network hangs, and the attempt they gave up on
	 * finally answers with numbers the replacement was meant to supply. The three
	 * responses differ deliberately, so "the stale one wrote back" and "the
	 * replacement wrote" cannot be the same number — which is what makes this
	 * fail when the bump, or the `gen !==` write-back guard, is removed.
	 */
	it('drops an answer whose generation moved on while it was in flight', async () => {
		const store = await freshStore();
		store.series(ID, FROM, TO);
		await vi.waitFor(() => expect(store.series(ID, FROM, TO)?.series[0].total).toBe(100));

		// Retry #1 goes out and hangs, carrying numbers that will be stale by the
		// time they arrive. Its REPLACEMENT then fails, deliberately: with a
		// replacement that succeeded, the stale write would be overwritten a
		// moment later and the assertion could no longer see whether it happened.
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

	/**
	 * **THE STRAND, and the reason the bump owes a replacement.**
	 *
	 * A window still on its FIRST read has no settled marker, so re-requesting
	 * "everything settled" cannot find it — and the bump has just condemned the
	 * one request it had. Left alone, that window ends with no answer, no marker,
	 * nothing in flight and no entry in either set, so `series()` never asks
	 * again and `#onChanged` cannot reach it either: a permanent silent blank,
	 * which is the defect this whole marker exists to end.
	 *
	 * It is the ORDINARY interleaving, not a corner. The page draws two windows
	 * with independent reads — the Today rows a fixed fortnight, the chart
	 * whichever window the control is on — so a chart that fails fast puts "Try
	 * again" on screen while the fortnight is still out, and the tap lands
	 * exactly here.
	 */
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

		// **Asserted through `seriesSettled` and the call count, never by reading
		// `series()`.** That accessor FETCHES on a miss, so polling it would issue
		// the very replacement this test is asking whether the store issued —
		// healing the defect from inside the assertion and passing either way. The
		// real surface has no such second chance: its `$derived` last re-ran while
		// the doomed read was still in flight, when `series()` could only skip, and
		// a discarded read writes nothing reactive to wake it again.
		await vi.waitFor(() => expect(store.seriesSettled(ID, OTHER_FROM, TO)).toBe(true));
		// The failed window, the condemned window, the retry, and the replacement.
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(4);
		expect(store.series(ID, OTHER_FROM, TO)?.series[0].total).toBe(7);
	});
});

/**
 * The same strand from the WRITE side, and the state a dropped comparison must
 * settle into.
 *
 * Every path that moves a comparison past what we hold for it goes through
 * `#bumpGen`, and a bump condemns any read already out for it. Three of the four
 * owe that read a replacement; the fourth — `#forget` — owes it nothing, and
 * must not leave a marker behind either.
 */
describe('a bump owes an in-flight read a replacement', () => {
	/**
	 * `update`, `accept` and `bind` all invalidate the windows and none of them
	 * fetches one. Landing on a read already in flight, they used to leave that
	 * window with no answer, no marker and no request — and unreachable by a live
	 * event, since it is in neither the cached nor the settled set.
	 *
	 * Nothing calls `series()` again here ON PURPOSE: a surface's `$derived`
	 * re-ran when the write cleared the caches, and could only skip, because the
	 * doomed read was still in flight at that moment.
	 */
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

		// Through the marker and the count, not through `series()` — that accessor
		// fetches on a miss, so polling it would issue the replacement this test is
		// asking whether the store issued, and pass either way.
		await vi.waitFor(() => expect(store.seriesSettled(ID, FROM, TO)).toBe(true));
		expect(h.getTrackerComparisonSeries).toHaveBeenCalledTimes(2);
		expect(store.series(ID, FROM, TO)?.series[0].total).toBe(42);
	});

	/**
	 * **`#forget` is the one bump that owes nothing**, and the marker must go with
	 * the comparison. A window left settled here would say "this read failed"
	 * about a comparison the viewer is simply not in any more — and would stop the
	 * next read ever starting if they were invited back.
	 */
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

	/** And a window that HAD settled in failure is cleared with the comparison, so
	 *  the same id offered again starts from a fresh read rather than from the
	 *  last session's failure. */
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
 * **The receiving end of `comparison.changed`.**
 *
 * The event is coarse by design — membership, settings and "somebody logged" all
 * arrive as the same id — so the response covers both halves: the open windows
 * now, undebounced, because that IS the live update somebody is watching, and
 * the entity behind a debounce.
 */
describe('the live event', () => {
	/**
	 * Put the event on the wire and let its own debounce run out inside THIS
	 * test.
	 *
	 * `#onChanged` schedules a 400ms entity re-read. A test that fires and then
	 * ends leaves that timer armed on the real clock, and it lands inside
	 * whichever test happens to be running 400ms later — where it calls the
	 * SHARED mocks and counts against that test's own assertions.
	 * `vi.clearAllMocks()` in `beforeEach` cannot help: the call arrives after it.
	 * It is the shape that passes alone and fails under parallel load, on a test
	 * whose subject is nowhere near the failure.
	 *
	 * Fake timers wrap the FIRING and nothing else: `freshStore` resets the module
	 * registry and re-imports the store, and doing that under fake timers makes
	 * the test depend on how much of the work the runner schedules as a macrotask.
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

	/**
	 * The MEMBERSHIP half of the same coarse event, coalesced: several people
	 * answering an invitation within a second are one re-read of the entity, not
	 * one each.
	 *
	 * Fake timers wrap the DEBOUNCE and nothing else — see `fireAndDrain`.
	 */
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

	/** When the re-read says the viewer cannot read it any more, the LIST decides
	 *  — it is authoritative about what they are still in, so a comparison
	 *  somebody was removed from leaves their page rather than sitting there
	 *  stale. */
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

	/**
	 * **A window that FAILED is restarted too, and it is the half that has to be
	 * spelled out.** A failed window holds no answer, so `#series` does not know
	 * about it at all — and the settled marker is what stops a re-render asking
	 * again, so this event is one of the few things left that can restart it. An
	 * event arriving is also evidence the server is reachable, which is exactly
	 * when a failed read is worth repeating.
	 */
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

	/**
	 * **An event landing on a read still in FLIGHT is queued, not dropped** — the
	 * case `#seriesDirty` exists for, and the one the tracker suite was missing
	 * while its media twin had it.
	 *
	 * That read went out before the log the event is about, so its answer is
	 * already behind. Dropping the event loses that log entirely: the running
	 * request resolves with pre-event data and nothing re-triggers. In a circle
	 * where several people log within a second, that is the tail of every burst
	 * silently missing from a chart the page calls live.
	 */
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

	/** And nothing at all for a comparison no window is open on. An event about
	 *  one nobody is looking at has nothing to refresh, and asking would spend a
	 *  request per event per comparison the viewer happens to be in. */
	it('asks for no window when none is held', async () => {
		const store = await freshStore();
		store.start();
		await fireAndDrain();
		expect(h.getTrackerComparisonSeries).not.toHaveBeenCalled();
	});
});
