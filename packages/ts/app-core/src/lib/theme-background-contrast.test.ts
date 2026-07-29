import { describe, expect, it } from 'vitest';
import { MIN_MASK_OPACITY, themeDefaultMask } from './background.js';
import type { Theme } from './prefs.svelte.js';

// Verifies the guardrail the background feature ships under: every shipped
// theme-matched default mask keeps the theme's foreground text at WCAG 2.2 AA
// (>= 4.5:1) over a masked photo. A photo can be anything, so the reference is
// a mid-tone (#808080) image — the canonical "average photo" — plus the darker
// and lighter mid-range on each side. (A guarantee over pure black/white
// photos would force near-opaque masks and delete the feature; the enforced
// MIN_MASK_OPACITY floor plus these verified defaults are the contract.)

// ── Color math ──────────────────────────────────────────────────────────────

type Rgb = [number, number, number]; // gamma-encoded sRGB, 0–1

/** OKLCH → gamma sRGB (the theme tokens in @pendi/ui app.css are oklch). */
function oklchToRgb(L: number, C: number, H: number): Rgb {
	const hRad = (H * Math.PI) / 180;
	const a = C * Math.cos(hRad);
	const b = C * Math.sin(hRad);
	const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const lin: Rgb = [
		4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
		-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
		-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_
	];
	return lin.map((c) => {
		const v = Math.min(1, Math.max(0, c));
		return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
	}) as Rgb;
}

/** HSL (the mask's color space) → gamma sRGB. */
function hslToRgb(h: number, s: number, l: number): Rgb {
	const sN = s / 100;
	const lN = l / 100;
	const k = (n: number) => (n + h / 30) % 12;
	const a = sN * Math.min(lN, 1 - lN);
	const f = (n: number) => lN - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
	return [f(0), f(8), f(4)];
}

/** WCAG relative luminance of a gamma sRGB color. */
function luminance([r, g, b]: Rgb): number {
	const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/** Source-over compositing in gamma sRGB space, per channel (what browsers do
 *  for plain CSS colors). */
function over(top: Rgb, alpha: number, bottom: Rgb): Rgb {
	return top.map((c, i) => alpha * c + (1 - alpha) * bottom[i]) as Rgb;
}

// ── Theme tokens (mirrors @pendi/ui app.css) ───────────────────────────────

const THEME_FOREGROUND: Record<Exclude<Theme, 'contrast' | 'system'>, Rgb> = {
	dawn: oklchToRgb(0.3, 0.02, 60),
	dusk: oklchToRgb(0.9, 0.013, 80),
	light: oklchToRgb(0.129, 0.042, 264.695),
	dark: oklchToRgb(0.984, 0.003, 247.858),
	sand: oklchToRgb(0.24, 0.02, 65),
	umber: oklchToRgb(0.92, 0.03, 88)
};

// The verified photo band: the sRGB mid-range a real photo's overall tone
// typically lands in.
const PHOTO_TONES: Rgb[] = [
	[0.4, 0.4, 0.4],
	[0.5, 0.5, 0.5],
	[0.6, 0.6, 0.6]
];

// ── The guardrails ──────────────────────────────────────────────────────────

describe('theme background contrast (WCAG 2.2 AA)', () => {
	const themes = Object.keys(THEME_FOREGROUND) as (keyof typeof THEME_FOREGROUND)[];

	it.each(themes)('%s default mask keeps foreground text AA over a mid-tone photo', (theme) => {
		const mask = themeDefaultMask(theme);
		const maskRgb = hslToRgb(mask.h, mask.s, mask.l);
		for (const photo of PHOTO_TONES) {
			const surface = over(maskRgb, mask.opacity / 100, photo);
			expect(contrast(THEME_FOREGROUND[theme], surface)).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('every shipped default clears the enforced minimum mask opacity', () => {
		for (const theme of themes) {
			expect(themeDefaultMask(theme).opacity).toBeGreaterThanOrEqual(MIN_MASK_OPACITY);
		}
	});

	it('the minimum mask opacity is a real floor', () => {
		expect(MIN_MASK_OPACITY).toBeGreaterThan(0);
		expect(MIN_MASK_OPACITY).toBeLessThanOrEqual(100);
	});

	it('system resolves to a concrete preset (no matchMedia here means light)', () => {
		expect(themeDefaultMask('system')).toEqual(themeDefaultMask('light'));
	});
});
