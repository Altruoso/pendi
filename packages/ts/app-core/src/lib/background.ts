// Pure helpers for the app-wide background pref (types, shipped presets, and
// the stored-shape guard). Kept out of prefs.svelte.ts so they stay plain,
// importable-anywhere TypeScript — the AA-contrast test verifies the presets
// here without touching the runes store.
import type { Theme } from './prefs.svelte.js';

/** How the app background advances between picked images. A subset of the
 *  Showcase transition set — transform/opacity only, so no filter animation. */
export type BackgroundTransition = 'fade' | 'slide' | 'zoom';

/** The legibility tint over a background image: user-tuned HSL + opacity. */
export interface BackgroundMask {
	/** Hue, 0–360. */
	h: number;
	/** Saturation, 0–100. */
	s: number;
	/** Lightness, 0–100. */
	l: number;
	/** Mask opacity, 0–100 (floored at {@link MIN_MASK_OPACITY} while an image
	 *  is active). */
	opacity: number;
}

/** The app-wide background: library media behind every post-login surface,
 *  under a legibility mask, over the theme's own `--background`. */
export interface BackgroundPrefs {
	/** Library media ids in rotation order (one id = a single still background). */
	itemIds: string[];
	mask: BackgroundMask;
	/** Image opacity over the theme surface, 0–100 — lower is quieter. */
	imageOpacity: number;
	/** Minutes between switches when 2+ items are picked. */
	rotate: number;
	transition: BackgroundTransition;
}

/** Legibility floor (WCAG-motivated): while an image is active the effective
 *  mask opacity never drops below this, so text keeps its footing on any photo. */
export const MIN_MASK_OPACITY = 25;

/** Rotation cadence choices when 2+ background images are picked. */
export const BACKGROUND_ROTATE_OPTIONS: { value: number; label: string }[] = [
	{ value: 5, label: 'Every 5 min' },
	{ value: 30, label: 'Every 30 min' },
	{ value: 60, label: 'Hourly' },
	{ value: 1440, label: 'Daily' }
];

export const BACKGROUND_TRANSITION_LABELS: Record<BackgroundTransition, string> = {
	fade: 'Crossfade',
	slide: 'Slide',
	zoom: 'Slow zoom'
};

function prefersDark(): boolean {
	return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * The theme-matched mask a first pick starts from — the theme's own surface
 * tone, so the first result already looks composed before touching a slider.
 * Opacities are tuned so each shipped default clears WCAG AA for the theme's
 * foreground over a mid-tone photo (verified in theme-background-contrast.test).
 * `contrast` has no preset: that theme ignores image backgrounds entirely.
 */
export function themeDefaultMask(theme: Theme): BackgroundMask {
	const resolved = theme === 'system' ? (prefersDark() ? 'dark' : 'light') : theme;
	switch (resolved) {
		case 'dawn': // warm linen
			return { h: 40, s: 55, l: 96, opacity: 55 };
		case 'dusk': // warm charcoal
			return { h: 35, s: 10, l: 15, opacity: 60 };
		case 'dark': // slate night
			return { h: 229, s: 65, l: 6, opacity: 60 };
		case 'sand': // warm poster paper
			return { h: 45, s: 45, l: 88, opacity: 65 };
		case 'umber': // burnt earth ground
			return { h: 35, s: 45, l: 10, opacity: 65 };
		default: // light (and the unused contrast fallback)
			return { h: 0, s: 0, l: 100, opacity: 55 };
	}
}

/** Whether a mask is one of the shipped theme defaults (i.e. the user never
 *  tuned it). A theme switch re-seeds ONLY these — a hand-tuned mask is the
 *  user's own and survives, with the render-time opacity floor still applying. */
export function isThemeDefaultMask(mask: BackgroundMask): boolean {
	const themes: Theme[] = ['dawn', 'dusk', 'dark', 'light', 'sand', 'umber'];
	return themes.some((t) => {
		const d = themeDefaultMask(t);
		return d.h === mask.h && d.s === mask.s && d.l === mask.l && d.opacity === mask.opacity;
	});
}

/** Guard a stored background shape (old versions, hand-edited storage): anything
 *  malformed collapses to null — the plain theme — never a runtime error. */
export function sanitizeBackground(bg: unknown): BackgroundPrefs | null {
	if (!bg || typeof bg !== 'object') return null;
	const b = bg as Record<string, unknown>;
	const itemIds = Array.isArray(b.itemIds)
		? b.itemIds.filter((x): x is string => typeof x === 'string')
		: [];
	if (!itemIds.length) return null;
	const m = (b.mask ?? {}) as Record<string, unknown>;
	const num = (v: unknown, fallback: number, min: number, max: number) =>
		typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
	return {
		itemIds,
		mask: {
			h: num(m.h, 0, 0, 360),
			s: num(m.s, 0, 0, 100),
			l: num(m.l, 100, 0, 100),
			opacity: num(m.opacity, 50, 0, 100)
		},
		imageOpacity: num(b.imageOpacity, 100, 0, 100),
		rotate: num(b.rotate, 30, 1, 10080),
		transition:
			b.transition === 'slide' || b.transition === 'zoom' || b.transition === 'fade'
				? b.transition
				: 'fade'
	};
}
