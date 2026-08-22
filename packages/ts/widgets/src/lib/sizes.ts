// Pendi's sizing surface: the @pendi/widget-sdk ladder (the contract a third-party
// widget targets) re-exported so the catalog's `../sizes.js` imports resolve, plus
// the size-token helpers below, which are Pendi's own.
export {
	SIZE_SPANS,
	spanToSize,
	densityOf,
	pixelDensity,
	contentTier,
	contentBox,
	tierAtLeast,
	tierAtMost,
	tierRank,
	isWide,
	isTall,
	TIER_ORDER,
	TIER_BREAKPOINTS,
	RICH_MAX_ASPECT,
	ASPECT_LANDSCAPE,
	rowsIn,
	rowsThatFit,
	ROW_PX,
	ROW_GAP_PX,
	TAP_MIN_PX,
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
 * The LAYOUT SHAPE a widget renders for, derived from the grid-independent size
 * token — so it answers ASPECT/structure (a `banner` is wide-and-short on every
 * grid) and never density: the same token is a 132 px box on a 320 px phone and a
 * 188 px box on a tablet, and the measured pixels win the moment they arrive.
 *
 * A strict SUBSET of {@link ContentTier} (the assertion below holds it that way),
 * but NOT a pre-measure fallback on its own — use {@link fallbackTierOf}.
 */
export type WidgetShape = 'micro' | 'strip' | 'rail' | 'card' | 'rich';

// The subset claim above, at compile time: a shape that is not a tier collapses
// `_ShapeIsATier` to `never` and this stops building, rather than becoming a type
// error at every `contentTier(cw, ch, shapeOf(size))` call site.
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
 * The tier a widget may assume for the ONE frame before it has measured itself:
 * the token's shape, capped at `card`. The cap is the point — a
 * `tower`/`panel`/`canvas` is placeable on (or clamped into) a 2-column phone
 * board, where it measures 264 × 404, so the raw shape would paint the fullest
 * layout inside the narrowest two-cell box on the board. DESIGN.md §"The tier
 * ladder"; `sizes.test.ts` proves the cap on every board and token, in both modes.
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
