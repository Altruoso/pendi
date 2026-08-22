// Reactive cache of custom emoji and sticker catalogs, keyed BY USER: a message
// bubble resolves the SENDER's catalog so recipients render the sender's custom
// emoji, while the composer and pickers use the viewer's own. A SvelteMap, so a
// component reading it inside `$derived` re-renders when the fetch lands. Server-
// bound: `unavailable` latches on ServerRequiredError so on-device degrades to
// "no custom emoji" instead of looping.
import { SvelteMap } from 'svelte/reactivity';
import type { EmojiCatalogEntry } from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { auth } from './auth.svelte.js';

export interface EmojiBundle {
	entries: EmojiCatalogEntry[];
	/** `shortcode -> entry`. */
	map: Map<string, EmojiCatalogEntry>;
	loading: boolean;
	error: boolean;
	/** True in local/on-device mode — the library is server-bound. */
	unavailable: boolean;
}

function emptyBundle(loading = false): EmojiBundle {
	return { entries: [], map: new Map(), loading, error: false, unavailable: false };
}

class EmojiCatalogStore {
	#cache = new SvelteMap<string, EmojiBundle>();
	#inflight = new Map<string, Promise<void>>();

	/** Their own emoji plus the global items. Kicks off a background fetch on the
	 *  first miss, and is safe to call inside `$derived`. */
	resolve(userId: string): EmojiBundle {
		if (!userId) return emptyBundle();
		const cached = this.#cache.get(userId);
		if (cached) return cached;
		if (!this.#inflight.has(userId)) {
			this.#inflight.set(userId, this.#load(userId));
		}
		return emptyBundle(true);
	}

	/** The current viewer's catalog. */
	self(): EmojiBundle {
		return this.resolve(auth.user?.id ?? '');
	}

	ensureLoaded(userId: string): void {
		this.resolve(userId);
	}

	/** Re-pull a user's catalog after a mutation. */
	refresh(userId: string): void {
		if (!userId) return;
		this.#cache.delete(userId);
		this.#inflight.delete(userId);
		this.resolve(userId);
	}

	refreshSelf(): void {
		this.refresh(auth.user?.id ?? '');
	}

	async #load(userId: string): Promise<void> {
		try {
			const entries = await api.getEmojiCatalog(userId);
			const map = new SvelteMap<string, EmojiCatalogEntry>();
			for (const e of entries) map.set(e.shortcode, e);
			this.#cache.set(userId, { entries, map, loading: false, error: false, unavailable: false });
		} catch (err) {
			if (err instanceof ServerRequiredError) {
				this.#cache.set(userId, { ...emptyBundle(), unavailable: true });
			} else {
				this.#cache.set(userId, { ...emptyBundle(), error: true });
			}
		} finally {
			this.#inflight.delete(userId);
		}
	}

	/** Filter the VIEWER's catalog by shortcode OR keyword. */
	search(query: string, limit = 8): EmojiCatalogEntry[] {
		const { entries } = this.self();
		const q = query.trim().toLowerCase();
		if (!q) return entries.slice(0, limit);
		const starts: EmojiCatalogEntry[] = [];
		const contains: EmojiCatalogEntry[] = [];
		for (const e of entries) {
			const hay = [e.shortcode, ...e.keywords];
			if (hay.some((h) => h.startsWith(q))) starts.push(e);
			else if (hay.some((h) => h.includes(q))) contains.push(e);
		}
		return [...starts, ...contains].slice(0, limit);
	}
}

export const emojiCatalog = new EmojiCatalogStore();
