// `unicode-emoji-json` is generated from Unicode CLDR, so new emoji arrive with a
// `pnpm update` rather than by hand. Its ~400 KB is imported dynamically, only
// once a picker actually opens.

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

	/** Idempotent, and a no-op off the browser. */
	ensure(): void {
		if (this.loaded || this.#loading || typeof window === 'undefined') return;
		this.#loading = true;
		void import('unicode-emoji-json/data-by-group.json')
			.then((m) => {
				this.groups = m.default;
				this.loaded = true;
			})
			.catch(() => {
				/* offline / chunk failed — pickers fall back to custom + quick row */
			})
			.finally(() => {
				this.#loading = false;
			});
	}

	/** Name OR slug, flattened across the groups. */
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
