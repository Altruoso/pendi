// Client-side appearance + accessibility preferences, persisted to localStorage
// under `pendi_prefs` — the same key the app.html boot script reads to theme the
// first paint.

// `system` follows the OS appearance live, resolving to `light` / `dark`.
export type Theme = 'dawn' | 'dusk' | 'light' | 'dark' | 'contrast' | 'sand' | 'umber' | 'system';
export type Accent = 'clementine' | 'sage' | 'terracotta' | 'sky' | 'lavender' | 'honey' | 'slate';
/** Edge + elevation language — structural rather than chromatic, so it composes
 *  with any {@link Theme} and any {@link Accent}. */
export type Style = 'default' | 'neobrutalist';
// `apple` is the system font — SF Pro on macOS and iOS.
export type AppFont = 'default' | 'atkinson' | 'opendyslexic' | 'apple' | 'grotesk';
export type Clock = '12h' | '24h';
export type TodayView = 'simple' | 'advanced';

// Kept in a plain module (no runes) so tests can import it; re-exported here so
// consumers keep one prefs import surface.
import {
	isThemeDefaultMask,
	sanitizeBackground,
	themeDefaultMask,
	type BackgroundPrefs
} from './background.js';
export * from './background.js';

export interface Prefs {
	theme: Theme;
	accent: Accent;
	style: Style;
	/** App-wide typeface — accessible alternatives swap body AND display faces. */
	appFont: AppFont;
	/** Bionic reading: bold the leading fixation of each word. */
	bionic: boolean;
	clock: Clock;
	/** Device-local on purpose, because the board is already sized per device. And
	 *  flipping to `simple` leaves the saved board untouched, so the arrangement
	 *  comes back intact. */
	todayView: TodayView;
	rhythmNudge: boolean;
	/** Recording bitrate (kbps) for voice notes — lower means smaller files. */
	voiceBitrate: number;
	/** Voice-note mic processing. Both default OFF — they're call-oriented and on
	 *  some Android phones route through a path that makes recordings very quiet. */
	voiceEchoCancellation: boolean;
	voiceNoiseSuppression: boolean;
	/** App-wide background image(s) from the media library; null = plain theme. */
	background: BackgroundPrefs | null;
	/** User ids who have answered the Playlist's one-time "new releases?" invitation
	 *  either way, so the ask never repeats. Keyed BY IDENTITY, not just by browser:
	 *  this file is shared by everyone who signs in here, and one person declining
	 *  must not silence the invitation for the next account. */
	releaseNudgeAnsweredFor: string[];
}

/** Selectable voice-note quality presets (kbps). */
export const VOICE_BITRATE_OPTIONS: { value: number; label: string }[] = [
	{ value: 16, label: 'Smallest (16 kbps)' },
	{ value: 24, label: 'Small (24 kbps)' },
	{ value: 32, label: 'Standard (32 kbps)' },
	{ value: 64, label: 'High (64 kbps)' },
	{ value: 96, label: 'Highest (96 kbps)' }
];

const KEY = 'pendi_prefs';
const DARK_THEMES: Theme[] = ['dusk', 'dark', 'umber'];

export const THEME_LABELS: Record<Theme, string> = {
	dawn: 'Dawn',
	dusk: 'Dusk',
	light: 'Light',
	dark: 'Dark',
	contrast: 'High contrast',
	sand: 'Sand',
	umber: 'Umber',
	system: 'System'
};
export const STYLE_LABELS: Record<Style, string> = {
	default: 'Soft',
	neobrutalist: 'Neobrutalist'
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
	opendyslexic: 'OpenDyslexic',
	apple: 'Apple (SF Pro)',
	grotesk: 'Space Grotesk'
};
export const CLOCK_LABELS: Record<Clock, string> = {
	'12h': '12-hour',
	'24h': '24-hour'
};
export const TODAY_VIEW_LABELS: Record<TodayView, string> = {
	simple: 'Simple',
	advanced: 'Advanced'
};

function localeClock(): Clock {
	try {
		return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
			? '12h'
			: '24h';
	} catch {
		return '24h';
	}
}

function systemPrefersDark(): boolean {
	return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
}

function defaults(): Prefs {
	return {
		theme: systemPrefersDark() ? 'dusk' : 'dawn',
		accent: 'clementine',
		style: 'default',
		appFont: 'default',
		bionic: false,
		clock: localeClock(),
		todayView: 'simple',
		rhythmNudge: true,
		voiceBitrate: 32,
		voiceEchoCancellation: false,
		voiceNoiseSuppression: false,
		background: null,
		releaseNudgeAnsweredFor: []
	};
}

class PrefsStore {
	current = $state<Prefs>(defaults());
	#mediaBound = false;

	get resolvedTheme(): Theme {
		if (this.current.theme === 'system') return systemPrefersDark() ? 'dark' : 'light';
		return this.current.theme;
	}

	get isDark(): boolean {
		return DARK_THEMES.includes(this.resolvedTheme);
	}

	/**
	 * @param overrideDefaults Platform-aware base defaults, used only on first run
	 *   (no stored prefs) — the native shell passes `system` + `apple` on Apple.
	 */
	init(overrideDefaults?: Partial<Prefs>) {
		const base = { ...defaults(), ...overrideDefaults };
		this.current = base;
		if (typeof localStorage !== 'undefined') {
			try {
				const raw = localStorage.getItem(KEY);
				if (raw) {
					const stored = { ...base, ...JSON.parse(raw) };
					stored.background = sanitizeBackground(stored.background);
					// Neobrutalist was once a THEME carrying the sand palette. It is a style
					// now, so split the old single value across the two axes rather than
					// dropping someone back to Dawn.
					if ((stored.theme as string) === 'neobrutalist') {
						stored.theme = 'sand';
						stored.style = 'neobrutalist';
					}
					this.current = stored;
				}
			} catch {
				/* ignore malformed prefs */
			}
		}
		this.bindSystemTheme();
		this.apply();
	}

	private bindSystemTheme() {
		if (this.#mediaBound || typeof matchMedia === 'undefined') return;
		this.#mediaBound = true;
		matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
			if (this.current.theme !== 'system') return;
			this.apply();
			// A still-default mask must follow the flip, or the old appearance's preset
			// sits under the new foreground and the AA guarantee breaks. A hand-tuned
			// mask is the user's own and stays.
			const bg = this.current.background;
			if (bg && isThemeDefaultMask(bg.mask)) {
				this.set('background', { ...bg, mask: themeDefaultMask('system') });
			}
		});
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
		el.dataset.theme = this.resolvedTheme;
		el.dataset.accent = p.accent;
		// Absent rather than "default", matching data-app-font: the CSS only ever
		// keys off the opt-in value, so an unset attribute IS the default style.
		if (p.style === 'default') delete el.dataset.style;
		else el.dataset.style = p.style;
		if (p.appFont === 'default') delete el.dataset.appFont;
		else el.dataset.appFont = p.appFont;
		el.classList.toggle('dark', this.isDark);
		el.style.colorScheme = this.isDark ? 'dark' : 'light';
	}
}

export const prefs = new PrefsStore();
