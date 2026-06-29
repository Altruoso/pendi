// Sizing/density now live in the neutral @pendi/widget-sdk (the contract a
// third-party widget targets). Re-exported here so existing `../sizes.js`
// imports across the catalog keep resolving.
export {
	SIZE_SPANS,
	spanToSize,
	densityOf,
	pixelDensity,
	type Density,
	type WidgetSize
} from '@pendi/widget-sdk';

import type { WidgetSize } from '@pendi/widget-sdk';

/**
 * The LAYOUT SHAPE a widget renders for. Derived from the (grid-independent) size
 * token, so it is the reliable signal for ASPECT/structure — a `banner` is always
 * wide-and-short and a `column` always narrow-and-tall, no matter the grid. Pair it
 * with `pixelDensity(cw, ch)` for fine density (font scale, how many rows fit), so a
 * widget writes ~3–5 layouts instead of nine:
 *  - `micro`  (tile)                 → an icon + a single key value
 *  - `strip`  (wide, banner)         → one short, wide horizontal row
 *  - `rail`   (tall, column)         → a lean vertical stack (narrow)
 *  - `card`   (block)                → the balanced, standard view
 *  - `rich`   (panel, tower, canvas) → the fullest view, with extras
 *
 * `rail`/`rich` cover two tokens each (taller vs. the base); the widget reads the
 * measured `ch` within the shape to fill the extra height (more rows, etc.).
 */
export type WidgetShape = 'micro' | 'strip' | 'rail' | 'card' | 'rich';

export function shapeOf(size: WidgetSize): WidgetShape {
	switch (size) {
		case 'tile':
			return 'micro';
		case 'wide':
		case 'banner':
			return 'strip';
		case 'tall':
		case 'column':
			return 'rail';
		case 'block':
			return 'card';
		case 'panel':
		case 'tower':
		case 'canvas':
		default:
			return 'rich';
	}
}

/** Every size token, small→large — the full `allowedSizes` for a fully responsive
 *  first-party widget (also the order the size picker presents). */
export const ALL_SIZES: WidgetSize[] = [
	'tile',
	'wide',
	'tall',
	'banner',
	'column',
	'block',
	'panel',
	'tower',
	'canvas'
];
