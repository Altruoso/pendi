// The Showcase widget can't reach the API client (the @pendi/widgets package is
// transport-agnostic), so app-core owns resolving a library item id → a
// renderable media descriptor and threads a resolver into the widget context.
// Results are cached in a SvelteMap so a widget reading `resolve(id)` inside a
// `$derived` re-renders the moment resolution lands. The resolved `url` is the
// server's STABLE, long-lived, cacheable presigned GET — so the same id maps to
// the same url across reads and the browser caches a heavy video instead of
// re-downloading it. A swap stores a new id (new key → new url), busting the
// cache naturally.
import { SvelteMap } from 'svelte/reactivity';
import type { LibraryItem } from '@pendi/types';
import type { ResolvedMedia } from '@pendi/widgets';
import { api, ServerRequiredError } from './api.js';

function toResolved(item: LibraryItem): ResolvedMedia {
	return {
		url: item.url,
		mimeType: item.mimeType,
		isVideo: item.mimeType.startsWith('video/'),
		...(item.width ? { width: item.width } : {}),
		...(item.height ? { height: item.height } : {})
	};
}

class MediaLibraryStore {
	// id → resolved (null = missing/unavailable). An absent key means "not yet
	// requested"; a present null means "resolved to nothing" (don't refetch).
	#cache = new SvelteMap<string, ResolvedMedia | null>();
	#inflight = new Set<string>();

	/** Synchronous read for widget render. Returns `undefined` while resolving (a
	 *  fetch is kicked off on first read), `null` when missing/deleted, else the
	 *  media. Safe to call from a `$derived` — the cache write lands in a microtask. */
	resolve(id: string): ResolvedMedia | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					const item = await api.getLibraryItem(id);
					this.#cache.set(id, item ? toResolved(item) : null);
				} catch (err) {
					// Server-bound (local/BYOK) → latch null so the widget shows its
					// placeholder. A transient error drops the entry so a later read retries.
					if (err instanceof ServerRequiredError) this.#cache.set(id, null);
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/** Seed the cache from an item we already hold (a picker selection or a fresh
	 *  upload), so the widget renders immediately with no round-trip. */
	prime(item: LibraryItem): void {
		this.#cache.set(item.id, toResolved(item));
	}

	/** Forget an id (e.g. after delete) so a re-pick of the same id re-resolves. */
	invalidate(id: string): void {
		this.#cache.delete(id);
		this.#inflight.delete(id);
	}
}

export const mediaLibrary = new MediaLibraryStore();
