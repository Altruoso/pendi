// Color language for the tracker heatmap. A tracker stores a `color` KEY (kept
// vendor/theme-neutral); we resolve it to the app's warm --kind-* / accent tokens
// here, and mix it toward --muted for each intensity level so "more log = darker"
// reads as one hue deepening — not a rainbow. Empty days are the faint track.
import type { Level } from './cells.js';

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

/** A CONTINUOUS cell background: the base hue at an opacity proportional to how
 *  much of the day's target (or derived scale) was met, laid over the faint track.
 *  `frac` is value ÷ scale (0..1+). 0 (or less) is the empty track; a small floor
 *  keeps a logged-but-tiny day just visible, and it deepens smoothly to full hue at
 *  100% — so a 30%-of-target day and a 100% day read as clearly different shades. */
export function fracBg(frac: number, key: string | undefined): string {
	const track = 'color-mix(in srgb, var(--muted) 55%, transparent)';
	if (!(frac > 0)) return track;
	const pct = Math.round(Math.min(1, Math.max(0.14, frac)) * 100);
	return `color-mix(in oklab, ${baseColor(key)} ${pct}%, ${track})`;
}

/** A soft fill for bars/area (single intensity, semi-transparent). */
export function fillColor(key: string | undefined, pct = 85): string {
	return `color-mix(in oklab, ${baseColor(key)} ${pct}%, transparent)`;
}
