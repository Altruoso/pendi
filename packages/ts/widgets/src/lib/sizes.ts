import type { WidgetSize } from './types.js';

/** Each size variant's gridstack span (columns × rows). */
export const SIZE_SPANS: Record<WidgetSize, { w: number; h: number }> = {
	tile: { w: 1, h: 1 },
	wide: { w: 2, h: 1 },
	tall: { w: 1, h: 2 },
	block: { w: 2, h: 2 },
	banner: { w: 3, h: 1 },
	column: { w: 1, h: 3 },
	panel: { w: 3, h: 2 },
	tower: { w: 2, h: 3 },
	canvas: { w: 3, h: 3 }
};

/** Nearest size variant for a given gridstack span (after a resize). */
export const spanToSize = (w: number, h: number): WidgetSize =>
	(Object.entries(SIZE_SPANS).find(([, s]) => s.w === w && s.h === h)?.[0] as WidgetSize) ??
	'block';

/**
 * Density bucket a widget switches its layout on — so adding a size never forces
 * new branches. tile/wide/tall → compact, block → full, ≥3 cells → expanded.
 */
export const densityOf = (s: WidgetSize): 'compact' | 'full' | 'expanded' =>
	s === 'tile' || s === 'wide' || s === 'tall' ? 'compact' : s === 'block' ? 'full' : 'expanded';

export type Density = 'compact' | 'full' | 'expanded';

/**
 * Content density from the widget's MEASURED pixel box — the reliable signal,
 * since an abstract span (e.g. 2×1) is a different physical size on a 2-col vs a
 * 6-col grid. Widgets self-measure (bind:clientWidth/Height) and pick a layout
 * that fits the box and elaborates with room: compact → full → expanded (extras).
 */
export const pixelDensity = (w: number, h: number): Density => {
	if (w === 0 || h === 0) return 'full'; // pre-measure: assume the common case
	// A single grid row (~130–150px) should still show a full card, not a bare
	// summary — only genuinely small tiles collapse to compact.
	if (w < 200 || h < 116) return 'compact';
	if (w >= 460 && h >= 320) return 'expanded';
	return 'full';
};
