// Sizing/density now live in the neutral @pendi/widget-sdk (the contract a
// third-party widget targets). Re-exported here so existing `../sizes.js`
// imports across the catalog keep resolving.
export {
	SIZE_SPANS,
	spanToSize,
	densityOf,
	pixelDensity,
	// The canonical density ladder every widget switches on (see the SDK for the
	// measured-box table each threshold is justified against).
	contentTier,
	contentBox,
	tierAtLeast,
	tierAtMost,
	tierRank,
	// Width/height questions — NOT `tierAtLeast(t, 'strip')`, which is true for
	// the narrowest box on the board.
	isWide,
	isTall,
	TIER_ORDER,
	TIER_BREAKPOINTS,
	// The two thresholds the ladder cannot express: `rich`'s aspect ceiling (a
	// 2:1 box is a banner, not a panel) and the one landscape/portrait line.
	RICH_MAX_ASPECT,
	ASPECT_LANDSCAPE,
	// Rule 2 as an API: how many rows fit whole AFTER the widget's own chrome,
	// and what a row costs.
	rowsIn,
	rowsThatFit,
	ROW_PX,
	ROW_GAP_PX,
	TAP_MIN_PX,
	// Board geometry — the one place the content box's `n × cell − 2 × margin`
	// is written down.
	BOARD_MARGIN_PX,
	EDIT_PILL_PX,
	spanContentPx,
	type ContentTier,
	type ContentBox,
	type RowsInOptions,
	type Density,
	type WidgetSize
} from '@pendi/widget-sdk';

import { tierAtMost, type ContentTier, type WidgetSize } from '@pendi/widget-sdk';

/**
 * The LAYOUT SHAPE a widget renders for. Derived from the (grid-independent) size
 * token, so it is the reliable signal for ASPECT/structure — a `banner` is always
 * wide-and-short and a `column` always narrow-and-tall, no matter the grid.
 *
 * It is a strict SUBSET of {@link ContentTier} on purpose (the assertion below
 * holds it that way) — but it is NOT a pre-measure fallback on its own: a
 * `tower` is `rich`, and a tower fits on a 2-column phone where it is really a
 * 264 × 404 `card`. Use {@link fallbackTierOf}, which caps the shape:
 *
 * ```ts
 * const box = $derived(contentBox(cw, ch, fallbackTierOf(size)));
 * ```
 *
 * The token tells you the intended aspect; the measured pixels tell you the
 * density, and the pixels win the moment they arrive — the same board size token
 * is a 132 px box on a 320 px phone and a 188 px box on a tablet:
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

// Compile-time guard for the subset claim above: if someone adds a shape that
// isn't a tier (or renames a tier), `_ShapeIsATier` collapses to `never` and this
// stops building — instead of quietly making `contentTier(cw, ch, shapeOf(size))`
// a type error at every call site that had trusted the doc comment.
type _ShapeIsATier = WidgetShape extends ContentTier ? true : never;
const _shapeIsATier: _ShapeIsATier = true;
void _shapeIsATier;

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

/**
 * The tier a widget may assume for the ONE frame before it has measured itself.
 *
 * The token's shape, capped at `card`. The cap is the whole point: `shapeOf`
 * answers "what aspect was this token designed for", which on a small board is
 * not "how big is this box". A `tower`/`panel`/`canvas` is placeable (or
 * clamped into) a 2-column phone board, where it measures 264 × 404 — so the raw
 * shape would paint `rich`, the fullest layout with extras, inside the
 * narrowest two-cell box on the board and then snap back on the next frame.
 * "Pre-measure must render something sane, never the largest layout."
 *
 * `card` is safe everywhere: it is at or below the measured tier of every size
 * token on every board we ship, in view and in edit mode — `sizes.test.ts`
 * asserts that exhaustively rather than trusting this paragraph.
 */
export const fallbackTierOf = (size: WidgetSize): ContentTier => {
	const shape = shapeOf(size);
	return tierAtMost(shape, 'card') ? shape : 'card';
};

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
