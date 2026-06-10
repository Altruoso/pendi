// Client-side appearance + accessibility preferences (ported from hazyquill's
// prefs store). Persisted to localStorage under `pendi_prefs` — the same key
// the app.html boot script reads to theme the first paint.

export type Theme = 'dawn' | 'dusk' | 'light' | 'dark' | 'contrast';
export type Accent =
	| 'clementine'
	| 'sage'
	| 'terracotta'
	| 'sky'
	| 'lavender'
	| 'honey'
	| 'slate';
export type AppFont = 'default' | 'atkinson' | 'opendyslexic';

export interface Prefs {
	theme: Theme;
	accent: Accent;
	/** App-wide typeface — accessible alternatives swap body AND display faces. */
	appFont: AppFont;
	/** Bionic reading: bold the leading fixation of each word. */
	bionic: boolean;
}

const KEY = 'pendi_prefs';
const DARK_THEMES: Theme[] = ['dusk', 'dark'];

export const THEME_LABELS: Record<Theme, string> = {
	dawn: 'Dawn',
	dusk: 'Dusk',
	light: 'Light',
	dark: 'Dark',
	contrast: 'High contrast'
};
export const ACCENT_LABELS: Record<Accent, string> = {
	clementine: 'Clementine',
	sage: 'Sage',
	terracotta: 'Terracotta',
	sky: 'Sky',
	lavender: 'Lavender',
	honey: 'Honey',
	slate: 'Slate'
};
export const APP_FONT_LABELS: Record<AppFont, string> = {
	default: 'Pendi default',
	atkinson: 'Atkinson Hyperlegible',
	opendyslexic: 'OpenDyslexic'
};

function defaults(): Prefs {
	const prefersDark =
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
	return {
		theme: prefersDark ? 'dusk' : 'dawn',
		accent: 'clementine',
		appFont: 'default',
		bionic: false
	};
}

class PrefsStore {
	current = $state<Prefs>(defaults());

	get isDark(): boolean {
		return DARK_THEMES.includes(this.current.theme);
	}

	init() {
		if (typeof localStorage !== 'undefined') {
			try {
				const raw = localStorage.getItem(KEY);
				if (raw) this.current = { ...defaults(), ...JSON.parse(raw) };
			} catch {
				/* ignore malformed prefs */
			}
		}
		this.apply();
	}

	set<K extends keyof Prefs>(key: K, value: Prefs[K]) {
		this.current = { ...this.current, [key]: value };
		this.persist();
		this.apply();
	}

	private persist() {
		if (typeof localStorage !== 'undefined') {
			localStorage.setItem(KEY, JSON.stringify(this.current));
		}
	}

	private apply() {
		if (typeof document === 'undefined') return;
		const el = document.documentElement;
		const p = this.current;
		el.dataset.theme = p.theme;
		el.dataset.accent = p.accent;
		if (p.appFont === 'default') delete el.dataset.appFont;
		else el.dataset.appFont = p.appFont;
		el.classList.toggle('dark', this.isDark);
		el.style.colorScheme = this.isDark ? 'dark' : 'light';
	}
}

export const prefs = new PrefsStore();
