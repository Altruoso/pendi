// Lazy-loaded, MAINTAINED unicode emoji dataset for the shared EmojiPicker. Uses
// `unicode-emoji-json` (auto-generated from Unicode CLDR), so new emoji arrive
// with a `pnpm update` — no hand-maintained list. The ~400 KB grouped data is
// dynamically imported only when a picker first opens, so it never weighs down
// the main bundle. Mirrors the app-core store of the same name; lives here so
// @pendi/ui (and everything downstream: widgets, app-core) can pick "any emoji".

export interface UnicodeEmoji {
	emoji: string;
	name: string;
	slug: string;
	skin_tone_support: boolean;
}
export interface UnicodeGroup {
	name: string;
	slug: string;
	emojis: UnicodeEmoji[];
}

class UnicodeEmojiStore {
	groups = $state<UnicodeGroup[]>([]);
	loaded = $state(false);
	#loading = false;

	/** Load the dataset once, on first picker open (idempotent, browser-only). */
	ensure(): void {
		if (this.loaded || this.#loading || typeof window === 'undefined') return;
		this.#loading = true;
		void import('unicode-emoji-json/data-by-group.json')
			.then((m) => {
				this.groups = m.default as unknown as UnicodeGroup[];
				this.loaded = true;
			})
			.catch(() => {
				/* offline / chunk failed — the picker shows its empty state */
			})
			.finally(() => {
				this.#loading = false;
			});
	}

	/** Flat search by emoji name OR slug (e.g. "fire" → 🔥, "joy" → 😂). */
	search(query: string, limit = 60): UnicodeEmoji[] {
		const q = query.trim().toLowerCase();
		if (!q) return [];
		const out: UnicodeEmoji[] = [];
		for (const g of this.groups) {
			for (const e of g.emojis) {
				if (e.name.includes(q) || e.slug.includes(q)) {
					out.push(e);
					if (out.length >= limit) return out;
				}
			}
		}
		return out;
	}
}

export const unicodeEmoji = new UnicodeEmojiStore();
