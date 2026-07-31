// Color language for the tracker heatmap. A tracker stores a `color` KEY (kept
// vendor/theme-neutral); we resolve it to the app's warm --kind-* / accent tokens
// here, and mix it toward --muted for each intensity level so "more log = darker"
// reads as one hue deepening — not a rainbow. Empty days are the faint track.
import { classify, classifyTarget, midWeight, type CellTier, type Stats } from './cells.js';

export interface HeatColor {
	key: string;
	label: string;
	/** The CSS base color (a token reference). */
	base: string;
}

/** The offered palette — each maps to an EXISTING warm token so the widget speaks
 *  the same color language as the timeline/energy system. Every base here must be a
 *  real token defined in @pendi/ui app.css (kinds --kind-* + lens tokens --leisure /
 *  --mind); an undefined var silently renders as a dark inherited color that blends
 *  into the background, so keep this list in sync with the theme. */
export const HEAT_COLORS: HeatColor[] = [
	{ key: 'clementine', label: 'Clementine', base: 'var(--primary)' },
	{ key: 'connection', label: 'Connection', base: 'var(--kind-connection)' },
	{ key: 'personal', label: 'You-time', base: 'var(--kind-personal)' },
	{ key: 'rest', label: 'Rest', base: 'var(--kind-rest)' },
	{ key: 'movement', label: 'Movement', base: 'var(--kind-movement)' },
	{ key: 'break', label: 'Warm', base: 'var(--kind-break)' },
	{ key: 'leisure', label: 'Leisure', base: 'var(--leisure)' },
	{ key: 'mind', label: 'Mind', base: 'var(--mind)' }
];

const BY_KEY = new Map(HEAT_COLORS.map((c) => [c.key, c]));

/** The base color for a tracker's color key (falls back to the accent). */
export function baseColor(key: string | undefined): string {
	return (key && BY_KEY.get(key)?.base) || 'var(--primary)';
}

/**
 * The same hue, made safe to set TEXT in.
 *
 * The palette is tuned to be read as FILL — a cell, a bar, a border — and on the
 * warm light themes it lands well under the contrast floor as ink: measured in
 * the gallery (dawn, `--card` rgb(248,242,235)) the raw tokens run 2.49–3.12:1,
 * and on `light` (#fff) 2.77–3.47:1, so most of them fail even the 3:1 large-text
 * bar and every one of them fails the 4.5:1 the small numeral in a `micro`
 * header needs. PRODUCT.md asks for AA on every theme/accent pairing we ship.
 *
 * Mixing toward `--foreground` rather than picking eight new tokens keeps this
 * ONE decision instead of eight, and it flips with the theme for free: on the
 * dark themes the same mix lightens the hue instead of darkening it. 40% is the
 * measured floor — the worst pairing on any theme (`--kind-break` / `--mind` on
 * dawn) comes out at 4.63:1, so the numeral clears AA for normal text at ANY
 * size, and no layout has to re-check contrast when it changes type step.
 * Chroma survives: the eight keys stay 4.6–7.2:1 and visibly distinct.
 */
export function textColor(key: string | undefined): string {
	return `color-mix(in oklab, ${baseColor(key)} 60%, var(--foreground))`;
}

/** A CONTINUOUS cell background whose OPACITY tracks how much of the day's target
 *  (or the busiest-day scale) was met: light days read faint, heavy days solid — a
 *  true alpha ramp, so a 30%-day and a 100%-day are clearly different depths rather
 *  than the same saturated hue. `frac` is value ÷ scale (0..1+). 0 (or less) is the
 *  faint grey track — a distinct "nothing" category from "did a little"; a small
 *  floor keeps a logged-but-tiny day just visible as the hue. */
export function fracBg(frac: number, key: string | undefined): string {
	if (!(frac > 0)) return 'color-mix(in srgb, var(--muted) 35%, transparent)';
	const pct = Math.round(Math.min(1, Math.max(0.18, frac)) * 100);
	return `color-mix(in srgb, ${baseColor(key)} ${pct}%, transparent)`;
}

/** Border for a heatmap cell by tier. Low outliers read as an OUTLINE (below the
 *  pack, no fill); empty days get a fainter grey outline so the grid stays legible;
 *  filled tiers are borderless. */
export function cellBorder(tier: CellTier, key: string | undefined): string {
	if (tier === 'low') return `1px solid color-mix(in srgb, ${baseColor(key)} 60%, transparent)`;
	if (tier === 'empty') return `1px solid color-mix(in srgb, var(--muted) 45%, transparent)`;
	return '1px solid transparent';
}

/** Fill for a heatmap cell by tier. Low/empty days have NO fill (border only);
 *  around-the-mean days are the base hue (alpha nudged by `weight` 0..1 so they
 *  still hint at magnitude); upper outliers are near-solid (a circle marks them). */
export function cellFill(tier: CellTier, weight: number, key: string | undefined): string {
	if (tier === 'low' || tier === 'empty') return 'transparent';
	if (tier === 'high') return `color-mix(in srgb, ${baseColor(key)} 90%, transparent)`;
	const pct = Math.round((0.42 + 0.46 * Math.min(1, Math.max(0, weight))) * 100);
	return `color-mix(in srgb, ${baseColor(key)} ${pct}%, transparent)`;
}

/** A soft fill for bars/area (single intensity, semi-transparent). */
export function fillColor(key: string | undefined, pct = 85): string {
	return `color-mix(in oklab, ${baseColor(key)} ${pct}%, transparent)`;
}

/** The shading inputs shared by every day cell (computed ONCE per series). */
export interface ShadeContext {
	/** True when the tracker has a daily goal — shade by fraction of it. */
	hasTarget: boolean;
	/** The daily goal (0 when there is none). */
	target: number;
	/** The count distribution (used only in the no-target, relative mode). */
	dist: Stats;
	colorKey: string | undefined;
}

export interface CellVisual {
	tier: CellTier;
	/** CSS background for the cell. */
	bg: string;
	/** CSS border for the cell. */
	border: string;
	/** Fill is dark enough that overlaid text should flip to `--background`. */
	deep: boolean;
}

/** The ONE place a day's count becomes a cell's look, so the compact grid and the
 *  month editor shade a given day IDENTICALLY. With a daily goal: met → `high`
 *  (marked), short → ramped by value ÷ target. Without one: judged against the
 *  series' own distribution (low → outline, mid → colored, high → marked). */
export function cellVisual(value: number, ctx: ShadeContext): CellVisual {
	if (ctx.hasTarget) {
		const tier = classifyTarget(value, ctx.target);
		const frac = tier === 'empty' ? 0 : value / (ctx.target || 1);
		return {
			tier,
			bg: tier === 'empty' ? 'transparent' : fracBg(frac, ctx.colorKey),
			border: cellBorder(tier, ctx.colorKey),
			deep: tier === 'high' || frac >= 0.6
		};
	}
	const tier = classify(value, ctx.dist);
	const weight = midWeight(value, ctx.dist);
	return {
		tier,
		bg: cellFill(tier, weight, ctx.colorKey),
		border: cellBorder(tier, ctx.colorKey),
		deep: tier === 'high' || weight >= 0.6
	};
}
