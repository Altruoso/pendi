// Tracked media + releases, shared by the Goals tab lists and anything else that
// needs the watchlist. Server-backed: in local/on-device mode the first call
// latches `unavailable` so the UI can teach instead of error-looping.
import type {
	MediaRelease,
	MediaSearchResult,
	TrackedMedia,
	UpdateTrackedRequest
} from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { mediaComparisons } from './media-comparisons.svelte.js';
import { trackerState } from './tracker-state.svelte.js';

class MediaStore {
	tracked = $state<TrackedMedia[]>([]);
	/** Strictly-future releases (next ~15 days) — the "Coming up" shelf. */
	releases = $state<MediaRelease[]>([]);
	/** Already-released drops from the last 30 days — feeds the backlog. */
	pastReleases = $state<MediaRelease[]>([]);
	loaded = $state(false);
	/** True in local mode (media tracking is server-bound). */
	unavailable = $state(false);
	/** Whether a load has FINISHED, however it finished — which neither `loaded`
	 *  (success only) nor `unavailable` (`ServerRequiredError` only) can say. A
	 *  caller that must tell an outage from an empty answer reads this. */
	settled = $state(false);
	#inflight: Promise<void> | null = null;

	/**
	 * Load the playlist and its release shelves. **Concurrent callers share one
	 * read**, because a page can hold many components that each call this on mount.
	 *
	 * **`force` deliberately does NOT join the queue.** Every caller that passes it
	 * is asking for something an in-flight read may predate; the retry button is the
	 * clearest case, where joining would report the failure already on screen.
	 */
	async load(force = false): Promise<void> {
		if (this.loaded && !force) return;
		if (!force && this.#inflight) return this.#inflight;
		const run = this.#read();
		this.#inflight = run;
		try {
			await run;
		} finally {
			if (this.#inflight === run) this.#inflight = null;
		}
	}

	/** Never rejects: the shared promise would otherwise hand one caller's failure to
	 *  another as an unhandled rejection. */
	async #read(): Promise<void> {
		try {
			const now = new Date();
			const horizon = new Date(now.getTime() + 15 * 86400000);
			const lookback = new Date(now.getTime() - 30 * 86400000);
			[this.tracked, this.releases, this.pastReleases] = await Promise.all([
				api.getTrackedMedia(),
				api.getReleases(now.toISOString(), horizon.toISOString()),
				api.getReleases(lookback.toISOString(), now.toISOString())
			]);
			this.loaded = true;
			this.unavailable = false;
		} catch (err) {
			if (err instanceof ServerRequiredError) this.unavailable = true;
			/* otherwise non-critical — stale lists keep serving */
		} finally {
			this.settled = true;
		}
	}

	async track(r: MediaSearchResult): Promise<void> {
		await api.trackMedia({
			kind: r.kind,
			provider: r.provider,
			externalId: r.externalId,
			title: r.title,
			imageUrl: r.imageUrl,
			url: r.url,
			meta: r.meta
		});
		// ADDING a row cannot move a point anybody is already showing.
		await this.load(true);
	}

	async untrack(t: TrackedMedia): Promise<void> {
		await api.untrackMedia(t.id);
		// **Removing the row moves the viewer's point to NOWHERE**, in the dangerous
		// direction: a cached position keeps asserting the frontier the deleted row
		// had, so the spoiler gate measures against a place the viewer no longer holds
		// and leaves members UNCOVERED who should now be covered. Not redundant with
		// the server's `media.comparison.changed` — see `patch`.
		mediaComparisons.invalidateForMedia(t.id);
		await this.load(true);
	}

	async patch(id: string, input: UpdateTrackedRequest): Promise<TrackedMedia> {
		const updated = await api.updateTrackedMedia(id, input);
		this.tracked = this.tracked.map((t) => (t.id === id ? updated : t));
		// Drop any derived media series, so a tracker over the "episodes watched"
		// signal reflects the change.
		trackerState.invalidateSignal('media', id);
		// Any comparison this row is bound to is showing a stale position — the
		// viewer's own, which is what its spoiler gate measures everybody else
		// against. NOT redundant with the server's `media.comparison.changed`: this
		// answers the viewer's own write without a round trip, and is the only thing
		// that answers it at all while the stream is down. Narrowed to the two fields
		// that move a position, where the server deliberately fires on the whole
		// PATCH.
		if (input.watchedEpisodes !== undefined || input.completed !== undefined) {
			mediaComparisons.invalidateForMedia(id);
		}
		return updated;
	}

	/** Reflect a row returned by a side channel (cover upload/revert), so every shelf
	 *  shows the change without a full reload. */
	adopt(updated: TrackedMedia): void {
		this.tracked = this.tracked.map((t) => (t.id === updated.id ? updated : t));
	}
}

export const media = new MediaStore();
