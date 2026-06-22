// Shared state + fetch layer for the chat media picker (GIFs / stickers / clips
// / memes via Klipy). Mirrors media-store.svelte.ts: server-backed, latches
// `unavailable` on ServerRequiredError (local/on-device mode) so the picker can
// teach instead of error-looping, and reports `available` (no server key) +
// `aliveKinds` straight from the feed envelope. Page fetches are de-duped by a
// composite key (syren's gifs.svelte.ts idiom) so an effect re-run or a double
// scroll-trigger never double-loads. Provider-neutral on purpose — an upload or
// emoji source could feed the same picker shell later.
import type {
	ClipCategory,
	ClipFeedEntry,
	ClipFeedMode,
	ClipKind,
	ClipTrackRequest
} from '@pendi/types';
import { api, ServerRequiredError } from './api.js';

export interface ClipPage {
	entries: ClipFeedEntry[];
	page: number;
	hasNext: boolean;
}

class ClipsStore {
	/** False once the server reports no Klipy key — show the teach panel. */
	available = $state(true);
	/** True in local/on-device mode (the picker is server-bound). */
	unavailable = $state(false);
	/** Kinds Klipy reports healthy right now (gates the tabs); null until known. */
	aliveKinds = $state<ClipKind[] | null>(null);
	/** Masonry hints from Klipy. */
	gridMinWidth = $state<number | undefined>(undefined);
	adMaxResizePercent = $state<number | undefined>(undefined);

	#cats = new Map<ClipKind, ClipCategory[]>();
	#inflight = new Map<string, Promise<ClipPage | null>>();

	/** Fetch one page. De-duped by (kind,mode,q,page). Returns null on a
	 *  transient error (the picker shows a retry), undefined-safe otherwise. */
	loadFeed(opts: {
		kind: ClipKind;
		mode: ClipFeedMode;
		q?: string;
		page: number;
	}): Promise<ClipPage | null> {
		const key = `${opts.kind}:${opts.mode}:${opts.q ?? ''}:${opts.page}`;
		const existing = this.#inflight.get(key);
		if (existing) return existing;
		const job = this.#fetch(opts);
		this.#inflight.set(key, job);
		void job.finally(() => this.#inflight.delete(key));
		return job;
	}

	async #fetch(opts: {
		kind: ClipKind;
		mode: ClipFeedMode;
		q?: string;
		page: number;
	}): Promise<ClipPage | null> {
		try {
			const res = await api.getClipFeed({
				kind: opts.kind,
				mode: opts.mode,
				...(opts.q ? { q: opts.q } : {}),
				page: opts.page,
				...(this.#lang() ? { lang: this.#lang() } : {}),
				device: this.#device()
			});
			this.available = res.available;
			this.unavailable = false;
			if (res.aliveKinds) this.aliveKinds = res.aliveKinds;
			if (res.gridMinWidth) this.gridMinWidth = res.gridMinWidth;
			if (res.adMaxResizePercent != null) this.adMaxResizePercent = res.adMaxResizePercent;
			return { entries: res.entries, page: res.page, hasNext: res.hasNext };
		} catch (err) {
			if (err instanceof ServerRequiredError) {
				this.unavailable = true;
				return { entries: [], page: opts.page, hasNext: false };
			}
			return null;
		}
	}

	async loadCategories(kind: ClipKind): Promise<ClipCategory[]> {
		const cached = this.#cats.get(kind);
		if (cached) return cached;
		try {
			const res = await api.getClipCategories(kind);
			this.available = res.available;
			this.#cats.set(kind, res.categories);
			return res.categories;
		} catch {
			return [];
		}
	}

	/** Best-effort engagement signal (server also fires `share` on send). */
	track(req: ClipTrackRequest): void {
		if (this.unavailable) return;
		void api.trackClip(req).catch(() => undefined);
	}

	#lang(): string | undefined {
		if (typeof navigator === 'undefined') return undefined;
		return navigator.language?.slice(0, 2) || undefined;
	}

	/** Viewport/screen hints so the server can fill Klipy's inline ad slots. */
	#device(): { width?: number; deviceW?: number; deviceH?: number; dpr?: number } {
		if (typeof window === 'undefined') return {};
		return {
			width: Math.min(window.innerWidth || 360, 480),
			deviceW: window.screen?.width,
			deviceH: window.screen?.height,
			dpr: window.devicePixelRatio
		};
	}
}

export const clips = new ClipsStore();
