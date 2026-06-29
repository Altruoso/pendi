// The per-day journal entry's read + autosave store. The @pendi/widgets package
// can't reach the API client, so app-core owns this and threads a read
// (`resolveJournal`) + the compose action into the widget context; the journal
// editor (also app-core) reads/writes the SAME store so the widget's preview
// stays in sync with the editor live. Mirrors tree-state.svelte.ts: a SvelteMap
// cache (so a `$derived`/`$effect` re-runs when content lands or changes), an
// optimistic write + 800 ms debounce, and a flush on page hide so the last
// keystroke always reaches the server before the app closes.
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

	/** Synchronous read for render: `undefined` while resolving, `null` when the day
	 *  has no entry, else the entry. Safe inside a `$derived` — re-runs when an
	 *  optimistic {@link update} lands. Keyed by ISO date. */
	resolve(date: string): JournalEntry | null | undefined {
		if (this.#cache.has(date)) return this.#cache.get(date);
		if (!this.#inflight.has(date)) {
			this.#inflight.add(date);
			void (async () => {
				try {
					// `?? null` so an empty/no-entry result is cached as "loaded, none"
					// (loading flips off, editor opens blank) rather than left undefined.
					this.#cache.set(date, (await api.getJournal(date)) ?? null);
				} catch (err) {
					// No server in this mode → treat as empty so the editor still works
					// locally; other errors stay uncached so a later read retries.
					if (err instanceof ServerRequiredError) this.#cache.set(date, null);
				} finally {
					this.#inflight.delete(date);
				}
			})();
		}
		return this.#cache.get(date);
	}

	/** Optimistically set a day's content + schedule a debounced server write. The
	 *  editor calls this on every change; writes coalesce per day, and a flush on
	 *  page hide guarantees the last edit lands. */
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
		// Fire-and-forget: the optimistic cache is locally authoritative; a failed
		// write (offline / no account) is swallowed and a later resolve re-reads.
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
