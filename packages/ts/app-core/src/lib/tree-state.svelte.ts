// A tree's mutable state — growth + environment + daily tally — lives ON the tree
// library item (the DB entity), NOT on a dashboard placement. So every placement of
// the same tree, on any dashboard or device, shares one growth/settings/tally. The
// @pendi/widgets package can't reach the API client, so app-core owns this store and
// threads a read (`resolveTreeState`) + write (`updateTreeState`) port into the
// widget context. Mirrors tree-library.svelte.ts (a SvelteMap cache so a widget
// reading inside a `$derived` re-renders the moment state changes) and the dashboards
// sync's robustness (optimistic write + 800 ms debounce + flush on page hide, so
// frequent waterings never hammer the API yet the last change still lands on close).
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

	/** Synchronous read for widget render: `undefined` while resolving, `null` when
	 *  the tree is missing/deleted, else the shared state (`{}` when never set). Safe
	 *  inside a `$derived` — re-runs when an optimistic {@link update} lands. */
	resolve(id: string): TreeWidgetState | null | undefined {
		if (this.#cache.has(id)) return this.#cache.get(id);
		if (!this.#inflight.has(id)) {
			this.#inflight.add(id);
			void (async () => {
				try {
					const item = await api.getLibraryItem(id);
					this.#cache.set(id, item ? ((item.state as TreeWidgetState) ?? {}) : null);
				} catch (err) {
					// No library storage in this mode (e.g. byok web): treat as empty so the
					// widget still works locally; other errors stay uncached so a read retries.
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

	/** Optimistically merge a patch into a tree's shared state and schedule a debounced
	 *  server write. Watering is frequent, so writes coalesce per tree; a flush on page
	 *  hide guarantees the last change reaches the server before the app closes. */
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
		// Fire-and-forget: the optimistic cache is locally authoritative; a failed write
		// (offline / no account) is swallowed and a later resolve re-reads the server.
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
