import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaRelease, TrackedMedia } from '@pendi/types';

/**
 * The playlist store's load-path behaviours, which the spoiler gate in "watching
 * together" rests on. `playlistGate`'s own tests take `settled` as a PARAMETER,
 * so nothing else proves the store ever produces it.
 *
 * A rune module IS reachable from this package's plugin-free vitest: `$state`
 * stubs to the identity in `vi.hoisted` and the singleton dependencies are
 * mocked — the `tracker-deltas.test.ts` / `todos-data.test.ts` pattern, which
 * documents itself in the first of those.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getTrackedMedia: vi.fn<() => Promise<TrackedMedia[]>>(),
		getReleases: vi.fn<(from: string, to: string) => Promise<MediaRelease[]>>(),
		untrackMedia: vi.fn<(id: string) => Promise<void>>(),
		updateTrackedMedia: vi.fn<(id: string, input: unknown) => Promise<TrackedMedia>>(),
		invalidateForMedia: vi.fn<(id: string) => void>(),
		invalidateSignal: vi.fn<(kind: string, id: string) => void>()
	};
});

class ServerRequiredError extends Error {}

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getTrackedMedia: () => h.getTrackedMedia(),
		getReleases: (from: string, to: string) => h.getReleases(from, to),
		untrackMedia: (id: string) => h.untrackMedia(id),
		updateTrackedMedia: (id: string, input: unknown) => h.updateTrackedMedia(id, input)
	}
}));

vi.mock('./media-comparisons.svelte.js', () => ({
	mediaComparisons: { invalidateForMedia: (id: string) => h.invalidateForMedia(id) }
}));

vi.mock('./tracker-state.svelte.js', () => ({
	trackerState: { invalidateSignal: (kind: string, id: string) => h.invalidateSignal(kind, id) }
}));

const row = (id = 'm1'): TrackedMedia => ({
	id,
	kind: 'anime',
	provider: 'anilist',
	externalId: '1',
	title: 'Frieren',
	addedAt: '2026-08-01T00:00:00.000Z',
	watchedEpisodes: []
});

/** A fresh module per test — `media` is a singleton holding its own flags. */
async function freshStore() {
	vi.resetModules();
	const { media } = await import('./media-store.svelte.js');
	return media;
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getTrackedMedia.mockResolvedValue([row()]);
	h.getReleases.mockResolvedValue([]);
	h.untrackMedia.mockResolvedValue(undefined);
});

describe('concurrent loads share one read', () => {
	it('answers five simultaneous callers with a single set of requests', async () => {
		const media = await freshStore();
		// Five position lists mounting in one tick is an ordinary friend page.
		await Promise.all([media.load(), media.load(), media.load(), media.load(), media.load()]);
		expect(h.getTrackedMedia).toHaveBeenCalledTimes(1);
		// Two shelves per load — "coming up" and the lookback the backlog reads.
		expect(h.getReleases).toHaveBeenCalledTimes(2);
		expect(media.loaded).toBe(true);
	});

	it('does not re-read once loaded', async () => {
		const media = await freshStore();
		await media.load();
		await media.load();
		expect(h.getTrackedMedia).toHaveBeenCalledTimes(1);
	});

	/** `force` is every caller that has a reason to distrust an in-flight answer:
	 *  a write, a login refresh, a signal refresh, a retry. */
	it('lets force bypass the join', async () => {
		const media = await freshStore();
		await media.load();
		await media.load(true);
		expect(h.getTrackedMedia).toHaveBeenCalledTimes(2);
	});
});

describe('settled records how the read ended', () => {
	it('is false before anything has been asked', async () => {
		const media = await freshStore();
		expect(media.settled).toBe(false);
	});

	/** `loaded` is set only on success and `unavailable` only for a
	 *  `ServerRequiredError`, so a plain rejection leaves both false — which without
	 *  `settled` is indistinguishable from a read still in flight. */
	it('settles on a plain rejection, with loaded and unavailable both still false', async () => {
		const media = await freshStore();
		h.getTrackedMedia.mockRejectedValue(new Error('offline'));
		await media.load();
		expect(media.settled).toBe(true);
		expect(media.loaded).toBe(false);
		expect(media.unavailable).toBe(false);
	});

	/** A blip on EITHER releases call fails the whole `Promise.all`, which is
	 *  how an unrelated shelf could take the playlist down with it. */
	it('settles when only a releases request fails', async () => {
		const media = await freshStore();
		h.getReleases.mockRejectedValue(new Error('5xx'));
		await media.load();
		expect(media.settled).toBe(true);
		expect(media.loaded).toBe(false);
	});

	it('settles on success too', async () => {
		const media = await freshStore();
		await media.load();
		expect(media.settled).toBe(true);
		expect(media.loaded).toBe(true);
	});

	it('latches unavailable for a mode with no playlist backend', async () => {
		const media = await freshStore();
		h.getTrackedMedia.mockRejectedValue(new ServerRequiredError('local'));
		await media.load();
		expect(media.unavailable).toBe(true);
		expect(media.settled).toBe(true);
	});

	/** A shared promise must not hand one caller's failure to another as a
	 *  rejection — `#read` swallows, so every joined caller simply resolves. */
	it('resolves every joined caller on a failed read', async () => {
		const media = await freshStore();
		h.getTrackedMedia.mockRejectedValue(new Error('offline'));
		await expect(Promise.all([media.load(), media.load()])).resolves.toBeDefined();
		expect(h.getTrackedMedia).toHaveBeenCalledTimes(1);
	});

	/** A failure must not latch: the next mount, or the Try again, gets a real
	 *  attempt rather than a permanently poisoned store. */
	it('retries after a failure rather than latching', async () => {
		const media = await freshStore();
		h.getTrackedMedia.mockRejectedValueOnce(new Error('offline'));
		await media.load();
		expect(media.loaded).toBe(false);
		await media.load();
		expect(media.loaded).toBe(true);
		expect(h.getTrackedMedia).toHaveBeenCalledTimes(2);
	});
});

describe('a write that moves the viewer’s point tells the comparison store', () => {
	/** The fail-OPEN direction: a cached position keeps asserting the frontier of a
	 *  row that no longer exists, leaving members uncovered who should now be
	 *  covered. */
	it('invalidates on untrack', async () => {
		const media = await freshStore();
		await media.untrack(row('m1'));
		expect(h.invalidateForMedia).toHaveBeenCalledWith('m1');
	});

	it('invalidates on a patch that moves a position', async () => {
		const media = await freshStore();
		h.updateTrackedMedia.mockResolvedValue(row('m1'));
		await media.patch('m1', { watchedEpisodes: [1, 2] });
		expect(h.invalidateForMedia).toHaveBeenCalledWith('m1');
		await media.patch('m1', { completed: true });
		expect(h.invalidateForMedia).toHaveBeenCalledTimes(2);
	});

	/** Narrow rather than over-broad: a cover change or a privacy toggle moves
	 *  nobody's position. */
	it('does not invalidate for a write that moves no position', async () => {
		const media = await freshStore();
		h.updateTrackedMedia.mockResolvedValue(row('m1'));
		await media.patch('m1', { openToCompany: true });
		await media.patch('m1', { imageUrl: 'https://example.com/a.png' });
		expect(h.invalidateForMedia).not.toHaveBeenCalled();
	});
});
