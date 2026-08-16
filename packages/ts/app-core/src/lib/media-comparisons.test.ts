import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaComparison, MediaComparisonProgressResponse } from '@pendi/types';
// The REAL error the client throws for a non-OK response, so what these tests
// hand the store is the shape the store will actually meet — `status` and all —
// rather than a stand-in that happens to satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';

/**
 * The positions read: when it fetches, when it deliberately does not, and what
 * survives a retry.
 *
 * A surface renders its failure notice from `progressSettled`, so this marker is
 * not bookkeeping — it is the thing a person sees. Its whole contract is a
 * four-way split that is easy to get backwards:
 *
 *  - a read in flight and a read that FAILED must be distinguishable, or a
 *    surface can only draw a blank it cannot explain;
 *  - a settled failure must not re-fetch on every unrelated re-render;
 *  - a WRITE must clear it, because writes do not fetch and would otherwise
 *    never restart a failed read;
 *  - a RETRY must NOT clear it, because the notice — and the button being
 *    pressed, with its own in-flight label — is rendered from it.
 *
 * That last one shipped backwards and is the reason this file exists.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton deps are
 * mocked — the `tracker-deltas.test.ts` pattern.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getMediaComparison: vi.fn<(id: string) => Promise<MediaComparison>>(),
		getMediaComparisonProgress: vi.fn<(id: string) => Promise<MediaComparisonProgressResponse>>(),
		acceptMediaComparison: vi.fn<(id: string, input: unknown) => Promise<MediaComparison>>(),
		listMediaComparisons: vi.fn<() => Promise<MediaComparison[]>>(),
		bindMediaComparisonMedia: vi.fn<(id: string, input: unknown) => Promise<MediaComparison>>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getMediaComparison: (id: string) => h.getMediaComparison(id),
		getMediaComparisonProgress: (id: string) => h.getMediaComparisonProgress(id),
		acceptMediaComparison: (id: string, input: unknown) => h.acceptMediaComparison(id, input),
		listMediaComparisons: () => h.listMediaComparisons(),
		bindMediaComparisonMedia: (id: string, input: unknown) => h.bindMediaComparisonMedia(id, input)
	}
}));

const ID = 'c1';

const comparison = (): MediaComparison => ({
	id: ID,
	scope: 'friend',
	owner: 'u1',
	mediaKind: 'anime',
	provider: 'anilist',
	externalId: '1',
	title: 'Frieren',
	createdAt: '2026-08-01T00:00:00.000Z',
	members: []
});

const answer = (): MediaComparisonProgressResponse => ({
	comparison: comparison(),
	progress: [{ userId: 'u1', watched: 3, furthest: 3 }]
});

/** A fresh module per test — the store is a singleton holding its own caches. */
async function freshStore() {
	vi.resetModules();
	const { mediaComparisons } = await import('./media-comparisons.svelte.js');
	return mediaComparisons;
}

/** A promise this test controls, so the IN-FLIGHT window can be asserted rather
 *  than inferred. The defect this file pins was only visible there. */
function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getMediaComparison.mockResolvedValue(comparison());
	h.getMediaComparisonProgress.mockResolvedValue(answer());
	h.listMediaComparisons.mockResolvedValue([]);
});

/**
 * Reading one comparison by id: the difference between GONE and FAILED.
 *
 * `/social/watch/<id>` is where a push about a comparison lands, and a person
 * tapping an older one after declining it, stepping out of it, or after the
 * steward ended it is completely ordinary. The page draws its skeleton for
 * `undefined` and "This one isn't here any more." for `null`, so which of the
 * two the store settles on IS what that person is told.
 *
 * The API answers a plain 404 for all three of those — and for a friendship that
 * has lapsed — deliberately refusing to say which, so an id cannot be used to
 * probe for one. Everything else that can reject is a FAILURE and must stay
 * uncached: a comparison the person is still in must never be reported as gone
 * because a request timed out.
 */
describe('reading one comparison', () => {
	/** The third state, and the one that makes the other two mean something: the
	 *  same call that answers `null` for a 404 and stays `undefined` on a failure
	 *  does hand back the row when the server has it. Without this the whole
	 *  success write could be deleted — cache and generation guard together — and
	 *  every other test here would still pass, because each of them asserts on a
	 *  read that failed. `/social/watch/<id>` would then hold its skeleton forever
	 *  for a comparison that DOES exist: the same defect this file was opened for,
	 *  arrived at from the opposite side. */
	it('settles with the comparison when the server has it, and asks once', async () => {
		const store = await freshStore();

		expect(store.get(ID)).toBeUndefined();
		await vi.waitFor(() => expect(store.get(ID)?.title).toBe('Frieren'));

		store.get(ID);
		expect(h.getMediaComparison).toHaveBeenCalledTimes(1);
	});

	it('settles as null for a 404, so the page can say it is not here any more', async () => {
		const store = await freshStore();
		h.getMediaComparison.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /media-comparisons/c1', {
				detail: 'No such comparison'
			})
		);

		store.get(ID);
		await vi.waitFor(() => expect(store.get(ID)).toBeNull());

		// And that is the ANSWER, not a gap: re-reading it asks nobody.
		store.get(ID);
		expect(h.getMediaComparison).toHaveBeenCalledTimes(1);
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
		h.getMediaComparison.mockRejectedValue(
			new PendiApiError(503, 'Pendi API 503 Service Unavailable for /media-comparisons/c1')
		);

		store.get(ID);
		await vi.waitFor(() => {
			expect(store.get(ID)).toBeUndefined();
			expect(h.getMediaComparison).toHaveBeenCalledTimes(2);
		});
	});

	/** Offline is not gone either. This is the shape a failed `fetch` actually
	 *  throws, and it carries no status at all. */
	it('leaves a network failure uncached', async () => {
		const store = await freshStore();
		h.getMediaComparison.mockRejectedValue(new TypeError('Failed to fetch'));

		store.get(ID);
		await vi.waitFor(() => {
			expect(store.get(ID)).toBeUndefined();
			expect(h.getMediaComparison).toHaveBeenCalledTimes(2);
		});
	});

	/**
	 * **404 and nothing adjacent to it.** The 4xx neighbours are refusals, and a
	 * refusal says nothing about whether the comparison exists. 400 is no longer
	 * hypothetical on this feature: the service answers one for a bind attempted
	 * on an invitation nobody has answered yet, so the status now travels these
	 * same paths with a live meaning of its own.
	 *
	 * This is the test that holds `isGone` to the single status it names; widen it
	 * to any 4xx and a person still in a comparison is told it ended.
	 */
	it('leaves a 400 uncached — a refusal is not a disappearance', async () => {
		const store = await freshStore();
		h.getMediaComparison.mockRejectedValue(
			new PendiApiError(400, 'Pendi API 400 Bad Request for /media-comparisons/c1')
		);

		store.get(ID);
		await vi.waitFor(() => {
			expect(store.get(ID)).toBeUndefined();
			expect(h.getMediaComparison).toHaveBeenCalledTimes(2);
		});
	});

	/**
	 * **A refusal is not a disappearance.** The service refuses `bind` for a
	 * member who has not answered their invitation yet, with a 400; this store
	 * settles a row to `null` for a 404. Two different numbers on purpose —
	 * `null` is the page saying "This one isn't here any more.", and a comparison
	 * somebody was just refused a bind on is still there, with their invitation
	 * still open on it.
	 *
	 * What keeps that true is that `bind` does not catch at all: the rejection
	 * goes straight to the caller and no cache is touched on the way. That is the
	 * property pinned here — a `bind` that grew a `catch` and settled the row from
	 * it fails this test. The 400 never reaches `isGone`, so this says nothing
	 * about that predicate's breadth; the 400 read above is what holds it to 404
	 * alone. Same seam and same reasoning as `comparisons-store.test.ts`, which
	 * mirrors this store.
	 */
	it('leaves the comparison standing when a bind is refused', async () => {
		const store = await freshStore();
		await vi.waitFor(() => expect(store.get(ID)?.title).toBe('Frieren'));

		h.bindMediaComparisonMedia.mockRejectedValue(
			new PendiApiError(400, 'Pendi API 400 Bad Request for /media-comparisons/c1/media', {
				detail: 'Accept the invitation first — your copy can come with it.'
			})
		);
		await expect(store.bind(ID, { mediaId: 'm1' })).rejects.toMatchObject({ status: 400 });

		expect(store.get(ID)?.title).toBe('Frieren');
	});
});

describe('the first read', () => {
	it('is undefined and unsettled while in flight, then settles with the answer', async () => {
		const store = await freshStore();
		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValue(d.promise);

		expect(store.progress(ID)).toBeUndefined();
		// In flight is NOT settled — the distinction the whole notice rests on.
		expect(store.progressSettled(ID)).toBe(false);

		d.resolve(answer());
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);
	});

	it('deduplicates concurrent readers', async () => {
		const store = await freshStore();
		store.progress(ID);
		store.progress(ID);
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(1);
	});
});

describe('a failed read', () => {
	it('settles without an answer, which is how a surface tells it from loading', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		expect(store.progress(ID)).toBeUndefined();
	});

	it('does not re-fire on a later read of the same dead endpoint', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		store.progress(ID);
		store.progress(ID);
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(1);
	});

	/** A mode with no comparison backend is a settled "there is nothing here",
	 *  not a failure to retry. */
	it('caches null for a ServerRequiredError', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new ServerRequiredError('local'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		expect(store.progress(ID)).toBeNull();
	});
});

describe('retryProgress keeps the marker the notice is drawn from', () => {
	/**
	 * **The regression this file was written for.**
	 *
	 * `retryProgress` used to reuse `#invalidateProgress`, which clears the
	 * marker synchronously before the fetch. Where only the positions read had
	 * failed, that made the surface's `trouble` go undefined the instant the
	 * button was pressed — unmounting the sentence AND the button carrying its
	 * own `disabled` and "Checking…", so the in-flight affordance added for
	 * exactly this branch could never appear, and the person got a blank column
	 * for the whole failure latency instead.
	 *
	 * Asserted MID-FLIGHT, because that is the only window it was ever wrong in.
	 */
	it('stays settled for the whole of a retry', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));

		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValue(d.promise);
		const inFlight = store.retryProgress(ID);

		// The notice — and the button being pressed — must still be rendered here.
		expect(store.progressSettled(ID)).toBe(true);
		expect(store.progress(ID)).toBeUndefined();

		d.resolve(answer());
		await inFlight;
		// Now there is data, so the notice goes away because the surface HAS
		// something to draw, not because the marker was cleared out from under it.
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);
		expect(store.progressSettled(ID)).toBe(true);
	});

	it('leaves the notice standing when the retry fails too', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));

		await store.retryProgress(ID);
		expect(store.progressSettled(ID)).toBe(true);
		expect(store.progress(ID)).toBeUndefined();
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);
	});

	/**
	 * **The PLAYLIST branch, which the cases above never reach.**
	 *
	 * The notice retries both reads, so this method is also called when the
	 * positions are perfectly good and the playlist is what failed. Dropping the
	 * cached answer there made `progress()` undefined for the length of the round
	 * trip — and a surface that tells the two failures apart can only read a
	 * settled read with no answer as that read having failed. The person tapped
	 * "Your playlist didn't load…" and watched it become "Couldn't load how far
	 * everyone has got.", a past-tense claim about a read that had succeeded.
	 *
	 * Asserted MID-FLIGHT, because that is the whole of the window it was wrong
	 * in, and the invariant it protects is: a settled read with no cached answer
	 * means the read failed.
	 */
	it('keeps a good answer through a retry, so a healthy read never reads as failed', async () => {
		const store = await freshStore();
		store.progress(ID);
		await vi.waitFor(() => expect(store.progress(ID)).not.toBeUndefined());

		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValue(d.promise);
		const inFlight = store.retryProgress(ID);

		// The answer that already succeeded is still here, so nothing can mistake
		// its absence for a failure of the read that produced it.
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);
		expect(store.progressSettled(ID)).toBe(true);

		const moved = answer();
		moved.progress = [{ userId: 'u1', watched: 9, furthest: 9 }];
		d.resolve(moved);
		await inFlight;
		// Replaced when its replacement lands, never blanked in between.
		expect(store.progress(ID)?.progress[0].furthest).toBe(9);
	});

	it('actually re-asks the server, unlike a plain read of a settled failure', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(1);

		h.getMediaComparisonProgress.mockResolvedValue(answer());
		await store.retryProgress(ID);
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);
		expect(store.progress(ID)).not.toBeUndefined();
	});
});

describe('a superseded read never writes back', () => {
	/**
	 * **What the generation bump is now the only thing holding up.**
	 *
	 * `retryProgress` used to drop the cached answer, and while it did, a
	 * superseded read landing late was mostly invisible: there was nothing under
	 * it to be wrong about. Now that the answer stays — for the playlist-branch
	 * reason spelled out above — the bump in `retryProgress` and the `gen !==`
	 * check on the success path of `#fetchProgress` are between them the whole
	 * defence, and either one alone is enough to let a stale answer overwrite a
	 * newer one.
	 *
	 * Two retries are what it takes to see it, because one retry cannot: its own
	 * bump happens BEFORE it captures the generation, so it always agrees with
	 * itself. Only a second retry moves the generation out from under a read
	 * already in flight.
	 *
	 * The person: taps retry, the network hangs, taps retry again — and the first
	 * attempt finally answers with a position the second attempt was meant to
	 * replace. It must not land. With the bump or the success guard removed it
	 * does, and the column shows a number from a read the user already gave up on.
	 */
	it('drops an answer whose generation moved on while it was in flight', async () => {
		const store = await freshStore();
		store.progress(ID);
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(3));

		// Retry #1 goes out and hangs, carrying a position that will be stale by
		// the time it arrives.
		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValue(d.promise);
		const first = store.retryProgress(ID);

		// Retry #2 bumps the generation out from under it. It issues no request of
		// its own — `#fetchProgress` returns early on `#progressInflight`, which is
		// its own separately-ticketed matter and NOT what this test pins. All that
		// matters here is that the generation has moved.
		await store.retryProgress(ID);

		const moved = answer();
		moved.progress = [{ userId: 'u1', watched: 9, furthest: 9 }];
		d.resolve(moved);
		await first;

		// The answer the user had before the retries, not the one from the attempt
		// they superseded. `9` here means a stale read wrote back.
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);
	});
});

describe('a write clears the marker, because a write does not fetch', () => {
	/**
	 * The mirror of the rule above, and why the clear belongs in
	 * `#invalidateProgress` rather than being deleted outright: `accept`, `bind`
	 * and a playlist edit all change what the positions are and none of them
	 * reads them, so the marker is what turns their invalidation into the next
	 * read.
	 */
	it('lets a failed read restart after accepting', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));

		h.acceptMediaComparison.mockResolvedValue(comparison());
		h.getMediaComparisonProgress.mockResolvedValue(answer());
		await store.accept(ID, { mediaId: 'm1' });

		expect(store.progressSettled(ID)).toBe(false);
		// And the next read of the surface fetches again rather than sitting on a
		// failure that is no longer current.
		store.progress(ID);
		await vi.waitFor(() => expect(store.progress(ID)).not.toBeUndefined());
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);
	});
});
