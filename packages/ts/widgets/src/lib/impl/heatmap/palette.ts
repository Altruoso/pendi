// Color language for the tracker heatmap. A tracker stores a `color` KEY (kept
// vendor/theme-neutral); we resolve it to the app's warm --kind-* / accent tokens
// here, and mix it toward --muted for each intensity level so "more log = darker"
// reads as one hue deepening — not a rainbow. Empty days are the faint track.
import type { Level, CellTier } from './cells.js';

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
	{ key: 'meal', label: 'Warm', base: 'var(--kind-meal)' },
	{ key: 'leisure', label: 'Leisure', base: 'var(--leisure)' },
	{ key: 'mind', label: 'Mind', base: 'var(--mind)' }
];

const BY_KEY = new Map(HEAT_COLORS.map((c) => [c.key, c]));

/** The base color for a tracker's color key (falls back to the accent). */
export function baseColor(key: string | undefined): string {
	return (key && BY_KEY.get(key)?.base) || 'var(--primary)';
}

// How far each level is mixed FROM the muted track TOWARD the base hue.
const LEVEL_MIX = [0, 28, 52, 76, 100] as const;

/** The cell background for an intensity level 0..4. Level 0 is the faint track;
 *  higher levels deepen toward the base hue via `color-mix` (theme-aware). */
export function levelBg(level: Level, key: string | undefined): string {
	if (level <= 0) return 'color-mix(in srgb, var(--muted) 55%, transparent)';
	return `color-mix(in oklab, ${baseColor(key)} ${LEVEL_MIX[level]}%, color-mix(in srgb, var(--muted) 55%, transparent))`;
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
