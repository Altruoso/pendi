// `@pendi/widgets` is transport-agnostic and cannot reach the API client, so
// app-core resolves a library item id into a renderable media descriptor and
// threads a resolver into the widget context. A `SvelteMap` so a widget reading
// `resolve(id)` inside a `$derived` re-renders the moment resolution lands.
//
// The resolved `url` is the server's STABLE, long-lived presigned GET: the same id
// maps to the same url across reads, so the browser caches a heavy video instead
// of re-downloading it, and a swap stores a new id that busts the cache naturally.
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
	// An ABSENT key means "not yet requested"; a present `null` means "resolved to
	// nothing", and is not refetched.
	#cache = new SvelteMap<string, ResolvedMedia | null>();
	#inflight = new Set<string>();

	/** `undefined` while resolving — the first read kicks the fetch off — and `null`
	 *  when it is missing. Safe to call from a `$derived`: the cache write lands in a
	 *  microtask. */
	resolve(id: string): ResolvedMedia | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					const item = await api.getLibraryItem(id);
					this.#cache.set(id, item ? toResolved(item) : null);
				} catch (err) {
					// Server-bound: latch null so the widget shows its placeholder. A
					// transient error leaves no entry, so a later read retries.
					if (err instanceof ServerRequiredError) this.#cache.set(id, null);
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/** Seed from an item already in hand, so the widget renders with no round-trip. */
	prime(item: LibraryItem): void {
		this.#cache.set(item.id, toResolved(item));
	}

	/** So a re-pick of the same id re-resolves. */
	invalidate(id: string): void {
		this.#cache.delete(id);
		this.#inflight.delete(id);
	}
}

export const mediaLibrary = new MediaLibraryStore();
