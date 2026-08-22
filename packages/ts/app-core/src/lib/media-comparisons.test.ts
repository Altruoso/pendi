import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaComparison, MediaComparisonProgressResponse } from '@pendi/types';
// The REAL error the client throws for a non-OK response, so what these tests
// hand the store carries `status` and all, rather than a stand-in that happens to
// satisfy whatever the code checks.
import { PendiApiError } from '@pendi/client';

/**
 * The media comparison STORE — the caches, the generation guard, and the seam
 * where a cached row meets a server that no longer has it. The pure readings live
 * in `media-comparison-view.ts` and are tested next door.
 *
 * Plugin-free vitest, so `$state` is the identity and the singleton deps are
 * mocked.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getMediaComparison: vi.fn<(id: string) => Promise<MediaComparison>>(),
		getMediaComparisonProgress: vi.fn<(id: string) => Promise<MediaComparisonProgressResponse>>(),
		acceptMediaComparison: vi.fn<(id: string, input: unknown) => Promise<MediaComparison>>(),
		listMediaComparisons: vi.fn<() => Promise<MediaComparison[]>>(),
		bindMediaComparisonMedia: vi.fn<(id: string, input: unknown) => Promise<MediaComparison>>(),
		declineMediaComparison: vi.fn<(id: string) => Promise<void>>(),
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
		getMediaComparison: (id: string) => h.getMediaComparison(id),
		getMediaComparisonProgress: (id: string) => h.getMediaComparisonProgress(id),
		acceptMediaComparison: (id: string, input: unknown) => h.acceptMediaComparison(id, input),
		listMediaComparisons: () => h.listMediaComparisons(),
		bindMediaComparisonMedia: (id: string, input: unknown) => h.bindMediaComparisonMedia(id, input),
		declineMediaComparison: (id: string) => h.declineMediaComparison(id)
	}
}));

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
	h.live.clear();
	h.getMediaComparison.mockResolvedValue(comparison());
	h.getMediaComparisonProgress.mockResolvedValue(answer());
	h.listMediaComparisons.mockResolvedValue([]);
});

/**
 * Reading one comparison by id: the difference between GONE and FAILED.
 *
 * `/social/watch/<id>` is where a push lands, and tapping an older one after
 * declining, stepping out, or the steward ending it is completely ordinary. The
 * page draws a skeleton for `undefined` and "This one isn't here any more." for
 * `null`, so which of the two the store settles on IS what that person is told.
 *
 * The API answers a plain 404 for all of those — and for a lapsed friendship —
 * refusing to say which, so an id cannot be used to probe for one. Everything
 * else that can reject is a FAILURE and must stay uncached.
 */
describe('reading one comparison', () => {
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

	/** The retry is what proves the entry stayed uncached: `#inflight` clears only
	 *  in the `finally`, and a cached answer would short-circuit `get` before it
	 *  asked again. */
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

	/** Holds `isGone` to the ONE status it names. Widen it to any 4xx and a person
	 *  still in a comparison is told it ended. */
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
	 * **A refusal is not a disappearance.** The service refuses `bind` for a member
	 * who has not answered their invitation with a 400; this store settles a row to
	 * `null` only for a 404. What keeps them apart is that `bind` does not catch at
	 * all — one that grew a `catch` and settled the row from it fails this test.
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
	it('drops an answer whose generation moved on while it was in flight', async () => {
		const store = await freshStore();
		store.progress(ID);
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(3));

		// The read that REPLACES this one fails, so nothing else can write and the only
		// number that could appear below is the stale one.
		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValueOnce(d.promise);
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		const first = store.retryProgress(ID);

		// Retry #2 bumps the generation out from under it, and is queued behind the
		// request already in flight rather than issuing one now.
		await store.retryProgress(ID);
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);

		const moved = answer();
		moved.progress = [{ userId: 'u1', watched: 9, furthest: 9 }];
		d.resolve(moved);
		await first;
		await vi.waitFor(() => expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(3));

		// The answer the user had before the retries, not the one from the attempt
		// they superseded. `9` here means a stale read wrote back.
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);
	});
});

/**
 * **A superseded read is REPLACED, never simply dropped.**
 *
 * Everything that supersedes a position read moves the generation first, which
 * condemns the read in flight: it is discarded on arrival, so it writes no answer
 * — and no marker either, because `finally` only settles a read whose generation
 * still matches. Whoever superseded it therefore owes it a replacement, or the
 * column sits blank with NO notice under it until something unrelated re-renders.
 */
describe('a superseded read is replaced', () => {
	it('answers a second retry with a read of its own once the first is discarded', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));

		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValueOnce(d.promise);
		const first = store.retryProgress(ID);
		await store.retryProgress(ID);
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);

		// The first attempt comes back to a generation that has moved on, so it is
		// thrown away — and the tap it was thrown away FOR gets its own request.
		h.getMediaComparisonProgress.mockResolvedValue(answer());
		d.resolve(answer());
		await first;
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(3));
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(3);
		expect(store.progressSettled(ID)).toBe(true);
	});

	it('sends a replacement after a write supersedes a read in flight, unasked', async () => {
		const store = await freshStore();
		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValueOnce(d.promise);
		store.progress(ID);
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(1);

		h.acceptMediaComparison.mockResolvedValue(comparison());
		await store.accept(ID, { mediaId: 'm1' });
		expect(store.progressSettled(ID)).toBe(false);

		const moved = answer();
		moved.progress = [{ userId: 'u1', watched: 9, furthest: 9 }];
		d.resolve(moved);

		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);
	});

	it('cancels the queued read, and settles nothing, for a comparison forgotten mid-read', async () => {
		const store = await freshStore();
		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValueOnce(d.promise);
		store.progress(ID);

		// A write while the read is out: this is what puts the id on the queue.
		h.acceptMediaComparison.mockResolvedValue(comparison());
		await store.accept(ID, { mediaId: 'm1' });

		// And then the viewer steps away from it entirely.
		h.declineMediaComparison.mockResolvedValue(undefined);
		await store.decline(ID);

		d.resolve(answer());
		await vi.waitFor(() => expect(store.get(ID)).toBeNull());
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(1);
		expect(store.progressSettled(ID)).toBe(false);
	});

	it('clears a settled failure when the comparison is forgotten', async () => {
		const store = await freshStore();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));

		h.declineMediaComparison.mockResolvedValue(undefined);
		await store.decline(ID);
		expect(store.progressSettled(ID)).toBe(false);

		// And the next read of that position actually goes out.
		h.getMediaComparisonProgress.mockResolvedValue(answer());
		store.progress(ID);
		await vi.waitFor(() => expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2));
	});
});

/**
 * The receiving end of `media.comparison.changed`, which is coarse by design: a
 * bare id, because a finer event would broadcast WHICH member just watched
 * something to everybody on the stream. So the response covers both halves of
 * what it can mean.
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
			h.live.get('media.comparison.changed')?.({
				type: 'media.comparison.changed',
				comparisonId: ID
			});
			await vi.advanceTimersByTimeAsync(500);
		} finally {
			vi.useRealTimers();
		}
	}

	it('subscribes to this feature’s own event and never the tracker’s', async () => {
		const store = await freshStore();
		store.start();

		expect([...h.live.keys()]).toEqual(['media.comparison.changed']);
		expect(h.connectLive).toHaveBeenCalled();
	});

	it('opens the wiring once, however many surfaces ask', async () => {
		const store = await freshStore();
		store.start();
		store.start();
		expect(h.connectLive).toHaveBeenCalledTimes(1);
	});

	it('refetches an open position, keeping the old numbers until the new ones land', async () => {
		const store = await freshStore();
		store.start();
		store.progress(ID);
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(3));

		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValue(d.promise);
		await fireAndDrain();

		// Mid-flight: still the numbers the person was reading a moment ago.
		expect(store.progress(ID)?.progress[0].furthest).toBe(3);

		const moved = answer();
		moved.progress = [{ userId: 'u1', watched: 9, furthest: 9 }];
		d.resolve(moved);
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(9));
	});

	it('restarts a position read that had failed', async () => {
		const store = await freshStore();
		store.start();
		h.getMediaComparisonProgress.mockRejectedValue(new Error('offline'));
		store.progress(ID);
		await vi.waitFor(() => expect(store.progressSettled(ID)).toBe(true));

		h.getMediaComparisonProgress.mockResolvedValue(answer());
		await fireAndDrain();
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(3));
	});

	it('queues an event that arrives while the first read is still out', async () => {
		const store = await freshStore();
		store.start();
		const d = deferred<MediaComparisonProgressResponse>();
		h.getMediaComparisonProgress.mockReturnValueOnce(d.promise);
		store.progress(ID);
		expect(store.progressSettled(ID)).toBe(false);

		await fireAndDrain();

		const moved = answer();
		moved.progress = [{ userId: 'u1', watched: 9, furthest: 9 }];
		h.getMediaComparisonProgress.mockResolvedValue(moved);
		// The pre-event read lands first and is honest about its own moment; the
		// queued one replaces it with what the event was announcing.
		d.resolve(answer());
		await vi.waitFor(() => expect(store.progress(ID)?.progress[0].furthest).toBe(9));
		expect(h.getMediaComparisonProgress).toHaveBeenCalledTimes(2);
	});

	it('asks for nothing when no position is being held', async () => {
		const store = await freshStore();
		store.start();
		await fireAndDrain();
		expect(h.getMediaComparisonProgress).not.toHaveBeenCalled();
	});

	it('reconciles the comparison itself, coalescing a burst into one read', async () => {
		const store = await freshStore();
		store.start();
		await vi.waitFor(() => expect(store.get(ID)?.title).toBe('Frieren'));
		expect(h.getMediaComparison).toHaveBeenCalledTimes(1);

		vi.useFakeTimers();
		try {
			const fire = h.live.get('media.comparison.changed');
			fire?.({ type: 'media.comparison.changed', comparisonId: ID });
			fire?.({ type: 'media.comparison.changed', comparisonId: ID });
			fire?.({ type: 'media.comparison.changed', comparisonId: ID });
			// Three events, and nothing has been re-read yet.
			expect(h.getMediaComparison).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(500);
		} finally {
			vi.useRealTimers();
		}
		// One re-read for the burst, not one each.
		await vi.waitFor(() => expect(h.getMediaComparison).toHaveBeenCalledTimes(2));
	});

	it('falls back to the list when the comparison can no longer be read', async () => {
		const store = await freshStore();
		store.start();
		await vi.waitFor(() => expect(store.get(ID)?.title).toBe('Frieren'));

		h.getMediaComparison.mockRejectedValue(
			new PendiApiError(404, 'Pendi API 404 Not Found for /media-comparisons/c1')
		);
		vi.useFakeTimers();
		try {
			h.live.get('media.comparison.changed')?.({
				type: 'media.comparison.changed',
				comparisonId: ID
			});
			await vi.advanceTimersByTimeAsync(500);
		} finally {
			vi.useRealTimers();
		}

		await vi.waitFor(() => expect(store.get(ID)).toBeNull());
		expect(h.listMediaComparisons).toHaveBeenCalled();
	});
});

describe('a write clears the marker, because a write does not fetch', () => {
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
