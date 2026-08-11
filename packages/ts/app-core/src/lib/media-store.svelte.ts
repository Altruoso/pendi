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

	async load(force = false): Promise<void> {
		if (this.loaded && !force) return;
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
		await this.load(true);
	}

	async untrack(t: TrackedMedia): Promise<void> {
		await api.untrackMedia(t.id);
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
		// against. Watching together has no realtime event of its own, so this write
		// is the only thing that knows. Narrowed to the two fields that move a
		// position: a cover change or an `openToCompany` toggle moves nothing.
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
