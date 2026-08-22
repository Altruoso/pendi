// @pendi/widgets is transport-agnostic, so app-core resolves a library `tree` id
// into a renderable descriptor and threads a resolver into the widget context.
// Mirrors media-library.svelte.ts: a SvelteMap cache, so a widget reading
// `resolve(id)` inside a `$derived` re-renders the moment resolution lands. The
// `url` is the server's stable, long-lived presigned GET, so the heavy geometry
// blob is fetched once and cached.
import { SvelteMap } from 'svelte/reactivity';
import type { LibraryItem, TreeSpec } from '@pendi/types';
import type { ResolvedTree } from '@pendi/widgets';
import { api, ServerRequiredError } from './api.js';

function toResolved(item: LibraryItem): ResolvedTree | null {
	if (!item.treeSpec) return null;
	return {
		url: item.url,
		treeSpec: item.treeSpec as TreeSpec,
		...(item.previewUrl ? { previewUrl: item.previewUrl } : {})
	};
}

class TreeLibraryStore {
	#cache = new SvelteMap<string, ResolvedTree | null>();
	#inflight = new Set<string>();

	/** Synchronous read for widget render. `undefined` while resolving, `null`
	 *  when missing/deleted, else the resolved tree. Safe inside a `$derived`. */
	resolve(id: string): ResolvedTree | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					const item = await api.getLibraryItem(id);
					this.#cache.set(id, item ? toResolved(item) : null);
				} catch (err) {
					if (err instanceof ServerRequiredError) this.#cache.set(id, null);
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/** Seed the cache from an item already in hand, so the widget renders with no
	 *  round-trip. */
	prime(item: LibraryItem): void {
		this.#cache.set(item.id, toResolved(item));
	}

	/** Forget an id, so a re-pick re-resolves. */
	invalidate(id: string): void {
		this.#cache.delete(id);
		this.#inflight.delete(id);
	}
}

export const treeLibrary = new TreeLibraryStore();
