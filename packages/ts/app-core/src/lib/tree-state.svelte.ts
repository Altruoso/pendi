// A tree's mutable state lives ON the tree library item, NOT on a dashboard
// placement, so every placement of the same tree — any dashboard, any device —
// shares one growth, settings and tally. `@pendi/widgets` cannot reach the API
// client, so app-core owns this store and threads a read and a write port into the
// widget context.
import { SvelteMap } from 'svelte/reactivity';
import type { LibraryItem } from '@pendi/types';
import type { TreeWidgetState } from '@pendi/widgets';
import { api, ServerRequiredError } from './api.js';

const SAVE_DEBOUNCE_MS = 800;

class TreeStateStore {
	#cache = new SvelteMap<string, TreeWidgetState | null>();
	#inflight = new Set<string>();
	#timers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	#dirty = new Set<string>();
	#listening = false;

	/** Synchronous, for a widget render: `undefined` while resolving, `null` for a
	 *  tree that is missing or deleted, `{}` for one whose state was never set.
	 *  Safe inside a `$derived` — it re-runs when an {@link update} lands. */
	resolve(id: string): TreeWidgetState | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					const item = await api.getLibraryItem(id);
					this.#cache.set(id, item ? ((item.state as TreeWidgetState) ?? {}) : null);
				} catch (err) {
					// No library storage in this mode: empty, so the widget still works
					// locally. Any other error stays uncached, so a read retries.
					if (err instanceof ServerRequiredError) this.#cache.set(id, {});
				} finally {
					this.#inflight.delete(id);
				}
			})();
		}
		return this.#cache.get(id);
	}

	/** Seed the cache from a library item already fetched elsewhere (skips a GET). */
	prime(item: LibraryItem): void {
		this.#cache.set(item.id, (item.state as TreeWidgetState) ?? {});
	}

	/** Optimistic, with the server write debounced per tree: watering is frequent,
	 *  and the flush on page hide is what gets the last change out before the app
	 *  closes. */
	update(id: string, patch: Partial<TreeWidgetState>): void {
		this.#ensureFlushHook();
		const current = this.#cache.get(id) ?? {};
		this.#cache.set(id, { ...current, ...patch });
		this.#dirty.add(id);
		clearTimeout(this.#timers.get(id));
		this.#timers.set(
			id,
			setTimeout(() => this.#flushOne(id), SAVE_DEBOUNCE_MS)
		);
	}

	#flushOne(id: string): void {
		clearTimeout(this.#timers.get(id));
		this.#timers.delete(id);
		if (!this.#dirty.delete(id)) return;
		const state = this.#cache.get(id);
		if (!state) return;
		// The optimistic cache is locally authoritative, so a failed write is
		// swallowed and a later resolve re-reads the server.
		void api.updateTreeState(id, state as Record<string, unknown>).catch(() => {});
	}

	#ensureFlushHook(): void {
		if (this.#listening || typeof document === 'undefined') return;
		this.#listening = true;
		const flushAll = () => {
			for (const id of [...this.#timers.keys()]) this.#flushOne(id);
		};
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') flushAll();
		});
		window.addEventListener('pagehide', flushAll);
	}
}

export const treeState = new TreeStateStore();
