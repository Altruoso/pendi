/**
 * The gallery's measurement probe — ONE implementation, shared by the dev gallery
 * (`src/routes/+page.svelte`) and the audit harness (`scripts/widget-audit.mjs`),
 * which reads it off `window` (see `GALLERY_BRIDGE`) rather than re-implementing
 * it. Two probes that disagree is worse than no probe.
 *
 * DEV-ONLY: it lives under `lib/dev/` so `svelte-check` type-checks it, and
 * `package.json`'s `files` excludes `dist/dev/**` so it never ships.
 *
 * It measures BOTH failure modes, because rule 6 ("fill the box") is as binding
 * as rule 1 ("nothing clips"):
 *
 *  - OVERRUN — a scroll size exceeding a client box. Red when the overflow is
 *    hidden (content is lost), amber when it scrolls.
 *  - UNDERFILL — painted content under {@link UNDERFILL_MIN} of the cell. The
 *    overrun probe is completely blind to this: one number in a 300 × 300
 *    iPad-mini tile scans perfectly clean.
 */

/** What a widget's cell is doing wrong, if anything. */
export interface CellProbe {
	/** Something overflows a box that HIDES it — content is lost. */
	clipped: boolean;
	/** Something overflows a box that SCROLLS — a choice, and only ever right
	 *  for a genuinely unbounded list. */
	scrolls: boolean;
	/** Bounding box of everything the tile paints ÷ the cell's area, 0–1 — how
	 *  much of its box the layout REACHES. See {@link UNDERFILL_MIN}. */
	fill: number;
	/** `fill < UNDERFILL_MIN` — the tile is floating in its box (rule 3). */
	underfilled: boolean;
	/**
	 * Tallest ink-free horizontal band ÷ cell height, 0–1 — the void INSIDE a
	 * layout, which {@link fill} cannot see (a bounding box is saturated by any two
	 * edge-pinned groups, so `justify-between` scores 100% around a hole).
	 *
	 * REPORTED, NOT ENFORCED. Treat a value over ~0.4 as rule 6's "dead 40%".
	 */
	deadBand: number;
}

/**
 * The share of its cell a tile's content has to REACH before it counts as filling
 * it (see {@link CellProbe.fill}).
 *
 * 0.55 is deliberately forgiving: the shell's frame alone costs 10–25% of a
 * 124 px tile before a glyph is drawn, so a layout that owns its whole body
 * scores ~0.75–0.9. What it flags is a `micro` branch shown in a 300 px tile, or
 * a number bottom-aligned in a 143 px body.
 *
 * The fix is nearly always the same: let the content block own the height
 * (`flex-1`) and centre INSIDE it, rather than hugging its own content and
 * pinning that lump to one edge.
 */
export const UNDERFILL_MIN = 0.55;

/** Where the gallery publishes {@link probeCell} and its own scan results for
 *  the audit harness. One name, so the script never guesses. */
export const GALLERY_BRIDGE = '__pendiWidgetGallery';

/** A cell's measurement plus the identity the harness reports it under. */
export interface CellReport extends CellProbe {
	key: string;
	widget: string;
	size: string;
	/** The cell's own pixel box, as rendered. */
	w: number;
	h: number;
	/** `contentTier(w, h)` — the tier the widget was really handed, so a harness
	 *  table can say WHICH layout is at fault, not just that one is. */
	tier: string;
}

/** What the gallery publishes on `window[GALLERY_BRIDGE]`. */
export interface GalleryBridge {
	/** `true` once a scan has landed and no rescan is in flight. */
	ready: () => boolean;
	/** Every scanned cell, in DOM order. */
	report: () => CellReport[];
	/** The board's geometry, for the harness's own table. */
	board: () => { device: string; board: number; columns: number; cell: number };
	/** Force a re-scan (after a viewport change, say) and resolve when it lands. */
	rescan: () => Promise<void>;
}

/**
 * Walk a cell's subtree and decide whether anything overruns its box.
 *
 * The walk, not just the root: an over-tall list makes the CELL scroll, but a
 * too-long word inside a `overflow-hidden` flex child is lost silently three
 * levels down and the root reports nothing at all.
 */
/**
 * Is this element deliberately hidden from sight but left for screen readers?
 *
 * Matches the box, not the class name, so it holds for Tailwind's `sr-only`, the
 * older `.visually-hidden` recipe, and a hand-rolled one — and cannot be fooled
 * by a utility rename. Both axes must be ≤ 1px: a 1px-TALL element that is still
 * hundreds wide is a rule or a divider, and if that clips it is a real defect.
 */
function isVisuallyHidden(el: HTMLElement): boolean {
	if (el.clientWidth > 1 || el.clientHeight > 1) return false;
	const cs = getComputedStyle(el);
	if (cs.position !== 'absolute' && cs.position !== 'fixed') return false;
	// Either clipping idiom counts — `clip` is what Tailwind still emits, and
	// `clip-path: inset(50%)` is the modern replacement some resets ship.
	const clip = cs.clip.replace(/\s+/g, '');
	return clip === 'rect(0px,0px,0px,0px)' || cs.clipPath.startsWith('inset(50%');
}

function scanOverrun(root: HTMLElement): { clipped: boolean; scrolls: boolean } {
	let clipped = false;
	let scrolls = false;
	const all: HTMLElement[] = [root];
	for (const el of root.querySelectorAll('*')) if (el instanceof HTMLElement) all.push(el);
	for (const el of all) {
		// Inline and zero-box elements report 0 client size; they can't clip.
		if (el.clientWidth === 0 && el.clientHeight === 0) continue;
		// Visually-hidden text (`sr-only`) is a 1×1 box that overflows ON PURPOSE —
		// that overflow IS the hiding technique, not lost content. Tailwind's
		// `sr-only` is `w-px h-px overflow-hidden clip-rect(0,0,0,0)`, so it clears
		// the 0×0 guard above and then trips every remaining test: ~80px of
		// scrollWidth against 1px of client box, `overflow: hidden`, no ellipsis,
		// no line clamp. Left unguarded this reports an accessibility affordance as
		// a rule-1 failure, and the cheapest way to turn the cell green is to
		// delete the screen-reader label — exactly the wrong incentive to hand a
		// widget author.
		if (isVisuallyHidden(el)) continue;
		const overW = el.scrollWidth - el.clientWidth;
		const overH = el.scrollHeight - el.clientHeight;
		if (overW <= 1 && overH <= 1) continue;
		const cs = getComputedStyle(el);
		const modes = `${cs.overflowX} ${cs.overflowY}`;
		if (modes.includes('auto') || modes.includes('scroll')) {
			scrolls = true;
			continue;
		}
		// `visible` does not clip — whichever ancestor actually hides overflow is
		// reached by this walk on its own. Flagging it here reports the ascender of
		// a `leading-none` heading as a bug.
		if (!modes.includes('hidden') && !modes.includes('clip')) continue;
		// Deliberate truncation is the RULE, not a defect: an ellipsis or a line
		// clamp is content the design CHOSE to cut, and it says so on screen.
		if (cs.textOverflow === 'ellipsis') continue;
		if ((cs.getPropertyValue('-webkit-line-clamp') || 'none') !== 'none') continue;
		clipped = true;
	}
	return { clipped, scrolls };
}

/**
 * Every painted leaf's rect, clipped to the cell — the one definition of "ink" on
 * this page. Both {@link scanReach} and {@link scanDeadBand} read it, so the two
 * metrics can never disagree about what counts as content.
 *
 * LEAVES only — an element with no element children. A `size-full` wrapper would
 * otherwise buy 100% of the reach for whatever it contains, which is exactly the
 * layout this is looking for.
 */
function leafRects(
	root: HTMLElement,
	cell: DOMRect
): Array<{ left: number; top: number; right: number; bottom: number }> {
	const out: Array<{ left: number; top: number; right: number; bottom: number }> = [];
	for (const el of root.querySelectorAll('*')) {
		if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) continue;
		// An SVG's internals are its own leaves; stop at the <svg> and take its box.
		const isSvgRoot = el instanceof SVGSVGElement;
		if (!isSvgRoot && el.childElementCount > 0) continue;
		if (!isSvgRoot && el.closest('svg')) continue;
		const cs = getComputedStyle(el);
		if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
		const r = el.getBoundingClientRect();
		if (!(r.width > 0) || !(r.height > 0)) continue;
		// An empty spacer buys no reach: no text, no image, no painted surface.
		if (
			el instanceof HTMLElement &&
			!el.textContent?.trim() &&
			!(el instanceof HTMLImageElement) &&
			!(el instanceof HTMLCanvasElement) &&
			!(el instanceof HTMLVideoElement) &&
			cs.backgroundImage === 'none' &&
			/,\s*0\)$/.test(cs.backgroundColor)
		)
			continue;
		// Clip to the cell — content that overflows is the OTHER probe's business,
		// and letting it count here would hide a clip behind a perfect fill score.
		out.push({
			left: Math.max(r.left, cell.left),
			top: Math.max(r.top, cell.top),
			right: Math.min(r.right, cell.right),
			bottom: Math.min(r.bottom, cell.bottom)
		});
	}
	return out;
}

/**
 * How much of the cell the content REACHES, 0–1: the bounding box of everything
 * the tile paints, over the cell's own area.
 *
 * REACH, NOT COVERAGE. The failure rule 6 names is content huddled in one corner
 * of a box it was given all of, which is a question about where the edges are and
 * not how many pixels are ink — coverage would flag every legitimate tile, since
 * text is mostly gaps.
 */
function scanReach(root: HTMLElement): number {
	const cell = root.getBoundingClientRect();
	if (!(cell.width > 0) || !(cell.height > 0)) return 0;
	let left = Infinity;
	let top = Infinity;
	let right = -Infinity;
	let bottom = -Infinity;
	for (const r of leafRects(root, cell)) {
		left = Math.min(left, r.left);
		top = Math.min(top, r.top);
		right = Math.max(right, r.right);
		bottom = Math.max(bottom, r.bottom);
	}
	if (!(right > left) || !(bottom > top)) return 0;
	return ((right - left) * (bottom - top)) / (cell.width * cell.height);
}

/**
 * The tallest horizontal band of the cell with no ink in it, as a fraction of the
 * cell's height.
 *
 * {@link scanReach} is STRUCTURALLY blind to this: it takes the UNION bounding
 * box of the leaves, so a layout pinning one group to the top and another to the
 * bottom saturates it by construction — 100% reach with a hole down the middle.
 * `justify-between` over two `shrink-0` groups is exactly that shape and the most
 * natural way to write a tile. Reach asks whether the content's edges reach the
 * box's; this asks whether there is a void inside it, and rule 6 needs both.
 *
 * VERTICAL ONLY: the cells are short and wide far more often than tall and
 * narrow, and a horizontal void between two columns usually reads as deliberate
 * spacing.
 */
function scanDeadBand(root: HTMLElement): number {
	const cell = root.getBoundingClientRect();
	if (!(cell.height > 0)) return 0;
	const spans: Array<[number, number]> = [];
	for (const r of leafRects(root, cell)) spans.push([r.top, r.bottom]);
	if (!spans.length) return 1;
	spans.sort((a, b) => a[0] - b[0]);
	// Merge the inked intervals, then the biggest hole is the answer — including
	// the two at the ends, which are the "floating in dead space" cases.
	let worst = spans[0][0] - cell.top;
	let end = spans[0][1];
	for (const [top, bottom] of spans) {
		if (top > end) worst = Math.max(worst, top - end);
		end = Math.max(end, bottom);
	}
	worst = Math.max(worst, cell.bottom - end);
	return Math.max(0, Math.min(1, worst / cell.height));
}

/** Measure one cell: does it overrun, does it fill, and is there a void in it? */
export function probeCell(root: HTMLElement): CellProbe {
	const { clipped, scrolls } = scanOverrun(root);
	const fill = Math.round(scanReach(root) * 1000) / 1000;
	const deadBand = Math.round(scanDeadBand(root) * 1000) / 1000;
	return { clipped, scrolls, fill, underfilled: fill < UNDERFILL_MIN, deadBand };
}
