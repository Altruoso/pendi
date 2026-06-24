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
