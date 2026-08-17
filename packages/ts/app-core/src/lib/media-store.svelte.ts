// Tracked media + releases, shared by the Goals tab lists and anything else
// that needs the watchlist (extracted from the Reader page when the tracker
// moved). Server-backed; in local/on-device mode the first call latches
// `unavailable` so the UI can teach instead of error-looping.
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
	/**
	 * Whether a load has FINISHED, however it finished.
	 *
	 * Neither `loaded` nor `unavailable` can say so: the first is set only on
	 * success and the second only for a `ServerRequiredError`, which by its own
	 * docstring comes from the local/embedded adapters alone. Every other
	 * rejection — offline, a 5xx, a blip on any ONE of the three requests below,
	 * since they share a `Promise.all` — used to leave both false forever, which
	 * is indistinguishable from "still loading" to anything watching. A caller
	 * that must tell an outage from an empty answer reads this.
	 */
	settled = $state(false);
	/** The read currently in flight, shared by every concurrent caller. */
	#inflight: Promise<void> | null = null;

	/**
	 * Load the playlist and its release shelves.
	 *
	 * **Concurrent callers share one read.** Components that need the playlist
	 * call this on mount, and a page can hold many of them at once — a friend's
	 * page renders one position list per shared title — so without this every
	 * mount in the same tick saw `loaded === false` and fired its own three
	 * requests.
	 *
	 * **`force` deliberately does NOT join the queue.** Every caller that passes
	 * it — a write that just changed the list, a login refresh, a signal refresh,
	 * a person tapping Try again — is asking for something an in-flight read may
	 * predate, and handing them that read back would answer a question they did
	 * not ask. The retry is the clearest case: joining would report the failure
	 * that is already on screen.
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

	/** The read itself. Never rejects — every outcome is recorded on the flags
	 *  above, so a shared promise cannot hand one caller's failure to another as
	 *  an unhandled rejection. */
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
		// Nothing to invalidate for a comparison: ADDING a row cannot move a point
		// anybody is already showing, and every surface reads the new row through
		// `media.tracked`, which the reload below refreshes reactively.
		await this.load(true);
	}

	async untrack(t: TrackedMedia): Promise<void> {
		await api.untrackMedia(t.id);
		// **Removing the row moves the viewer's point to NOWHERE**, and that is a
		// move the spoiler gate has to hear about — unlike `track`, and in the
		// dangerous direction. A cached position keeps asserting the frontier the
		// deleted row had, so the gate measures against a place the viewer no
		// longer holds and leaves members UNCOVERED who should now be covered.
		// `patch` is the one write path for an UPDATE; this is the other way a
		// point moves, and it needs the same line. The server announces this one
		// too — untracking fans out the same `media.comparison.changed` that a
		// mark does, after the delete, from `TrackedMediaService`, so the chat
		// tool reaches it as well as `DELETE /media/track/:id` — and under the
		// same reading as in `patch`: `media-comparisons.svelte.ts` does now
		// subscribe, and this local invalidate is still not redundant, because it
		// answers the viewer's own write without a round trip and is the only
		// thing that answers it at all while the stream is down.
		mediaComparisons.invalidateForMedia(t.id);
		await this.load(true);
	}

	/** Patch a tracked row and reflect it in the list immediately. */
	async patch(id: string, input: UpdateTrackedRequest): Promise<TrackedMedia> {
		const updated = await api.updateTrackedMedia(id, input);
		this.tracked = this.tracked.map((t) => (t.id === id ? updated : t));
		// Marking episodes captures the "episodes watched" ambient signal; drop any
		// derived media series so a tracker over it reflects the change.
		trackerState.invalidateSignal('media', id);
		// Any comparison this row is bound to is now showing a stale position — the
		// viewer's own, which is also what its spoiler gate measures everybody else
		// against. The API publishes `media.comparison.changed` on this write, and
		// the marker is inside its own audience, so it reaches this user's OTHER
		// devices — where `media-comparisons.svelte.ts` subscribes to it. This
		// local invalidate is not redundant with that: it answers the viewer's own
		// write immediately rather than after a round trip, and it is the only
		// thing that answers it at all while the stream is down. Narrowed to the
		// two fields that move a position: a cover change or an `openToCompany`
		// toggle moves nothing. The server deliberately does NOT narrow — it fires
		// on the whole PATCH — so the two are not the same line drawn twice.
		if (input.watchedEpisodes !== undefined || input.completed !== undefined) {
			mediaComparisons.invalidateForMedia(id);
		}
		return updated;
	}

	/** Reflect a row returned by a side channel (cover upload/revert) in the
	 *  list, so every shelf shows the change without a full reload. */
	adopt(updated: TrackedMedia): void {
		this.tracked = this.tracked.map((t) => (t.id === updated.id ? updated : t));
	}
}

export const media = new MediaStore();
