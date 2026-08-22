// The per-day journal entry's read + autosave store. It lives in app-core
// because @pendi/widgets cannot reach the API client, and the journal editor
// reads and writes the SAME store, so the widget's preview stays in sync live.
import { SvelteMap } from 'svelte/reactivity';
import { journalPreview, type JournalEntry } from '@pendi/types';
import { api, ServerRequiredError } from './api.js';

const SAVE_DEBOUNCE_MS = 800;

class JournalStateStore {
	#cache = new SvelteMap<string, JournalEntry | null>();
	#inflight = new Set<string>();
	#timers = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	#dirty = new Set<string>();
	#listening = false;

	/** Synchronous read for render, keyed by ISO date: `undefined` while
	 *  resolving, `null` when the day has no entry, else the entry. Safe inside a
	 *  `$derived` — it re-runs when an optimistic {@link update} lands. */
	resolve(date: string): JournalEntry | null | undefined {
		if (this.#cache.has(date)) return this.#cache.get(date);
		if (!this.#inflight.has(date)) {
			this.#inflight.add(date);
			void (async () => {
				try {
					// `?? null` so no-entry caches as "loaded, none" rather than staying
					// `undefined`, which reads as still loading.
					this.#cache.set(date, (await api.getJournal(date)) ?? null);
				} catch (err) {
					// No server in this mode: treat as empty so the editor still works
					// locally. Other errors stay UNCACHED, so a later read retries.
					if (err instanceof ServerRequiredError) this.#cache.set(date, null);
				} finally {
					this.#inflight.delete(date);
				}
			})();
		}
		return this.#cache.get(date);
	}

	/** Optimistically set a day's content and schedule a debounced write. The
	 *  editor calls this on every change; writes coalesce per day, and the
	 *  page-hide flush is what guarantees the last edit lands. */
	update(date: string, content: string): void {
		this.#ensureFlushHook();
		const now = new Date().toISOString();
		this.#cache.set(date, {
			date,
			content,
			preview: journalPreview(content),
			updatedAt: now
		});
		this.#dirty.add(date);
		clearTimeout(this.#timers.get(date));
		this.#timers.set(
			date,
			setTimeout(() => this.#flushOne(date), SAVE_DEBOUNCE_MS)
		);
	}

	#flushOne(date: string): void {
		clearTimeout(this.#timers.get(date));
		this.#timers.delete(date);
		if (!this.#dirty.delete(date)) return;
		const entry = this.#cache.get(date);
		if (!entry) return;
		// Fire-and-forget: the optimistic cache is locally authoritative, so a
		// failed write is swallowed and a later resolve re-reads.
		void api.updateJournal(date, { content: entry.content }).catch(() => {});
	}

	#ensureFlushHook(): void {
		if (this.#listening || typeof document === 'undefined') return;
		this.#listening = true;
		const flushAll = () => {
			for (const date of [...this.#timers.keys()]) this.#flushOne(date);
		};
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') flushAll();
		});
		window.addEventListener('pagehide', flushAll);
	}
}

export const journalState = new JournalStateStore();
