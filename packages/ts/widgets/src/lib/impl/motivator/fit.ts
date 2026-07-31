/**
 * Typesetting the ONE thing the Motivator shows: a line of text, sized so it
 * FILLS its measured box and still wraps WHOLE.
 *
 * Every other widget on the board budgets ROWS (`rowsIn`) — a row is a known
 * height and the only question is how many fit. This widget has no rows: it is
 * a single sentence, so "does it fit" is a question about line BREAKING, which
 * depends on the string, the box's width, the size the type is set at, and the
 * face the user picked (the app ships five, and Atkinson/OpenDyslexic are
 * materially wider than Fraunces). A character-count guess answers that wrong
 * on at least two of them, which is how the old `Math.sqrt(area / len)` fitter
 * produced a line clipped mid-word at 159 px and a 36 px line floating in a
 * 616 x 932 tower.
 *
 * So this MEASURES, with three properties that keep it honest:
 *
 *  1. AT THE SIZE IT ASKS ABOUT. An earlier draft measured every word once at a
 *     reference size and scaled the widths linearly, which is ~4x cheaper and
 *     WRONG on a face with size-dependent tracking: Apple's system font is one
 *     (`-apple-system` resolves to a different optical cut at 100 px than at
 *     55 px), and it put six lines of 55 px type inside a four-line budget.
 *     `measureText` is microseconds; a whole fit is ~100 calls.
 *  2. NO FEEDBACK. Nothing here reads the rendered line's own size, so the
 *     chosen size can never move the box it was chosen from. (An `$effect` that
 *     shrank the type until it stopped overflowing would re-enter through the
 *     layout and take a frame per step — and the gallery's probe would scan it
 *     mid-convergence.)
 *  3. A HONEST FAILURE. {@link fitFontPx} returns 0 when the text cannot be set
 *     legibly in the box at all, so the widget shows a SHORTER line rather than
 *     shrinking this one into unreadability (DESIGN.md rule 2 — fewer facts
 *     rendered whole beats more rendered clipped).
 *
 * The wrap simulated here is a greedy one, which is what the browser does; the
 * rendered line uses `text-wrap: balance`, which keeps that line COUNT and only
 * evens the ragged edge. `text-wrap: pretty` would NOT be safe here — it moves a
 * word down to avoid an orphan, which is a line the fitter never budgeted for.
 */

/** The tightest line box the tile typesets at, as a multiple of the font size.
 *  It is a FLOOR, not the value used: whatever height the fitted lines leave
 *  over is spent on leading (see the caller), so a quote breathes instead of
 *  sitting in a block with dead margin under it. */
export const LINE_HEIGHT = 1.22;

/** The loosest. Past this the lines stop reading as one sentence. */
export const MAX_LINE_HEIGHT = 1.6;

/**
 * The loosest a PORTRAIT box may set. Same words, other problem: in a 153 px
 * column the size is bounded by the WIDTH (a word wider than the column
 * overruns at any line count), so the height is left over no matter how many
 * lines are allowed — a five-word warm line tops out around 43 px and the
 * tightest leading leaves a third of a 1x3 rail empty. Air BETWEEN the lines is
 * what a poster wants; air under them is the floating rule 6 forbids.
 *
 * Only the caller's leading uses this. {@link faceLineHeight} stays clamped to
 * {@link MAX_LINE_HEIGHT}, because that is the FLOOR the fit budgets with and
 * raising it would make every fit conservative on a tall-metric face.
 */
export const MAX_LINE_HEIGHT_PORTRAIT = 2;

/** The face a line is being set in — read off the rendered element, so the
 *  measurement follows the app's font axis (`--font-display`) rather than
 *  assuming Fraunces. */
export interface Face {
	family: string;
	weight: string;
	style: string;
}

/** What to assume before the element has been read (and on the server). */
export const DEFAULT_FACE: Face = { family: 'serif', weight: '500', style: 'normal' };

/** Split a line into the units a wrap can break between. */
export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

let sharedCtx: CanvasRenderingContext2D | null | undefined;

/**
 * One canvas for the whole board, set to `face` at `px`. Creating one per
 * measurement is a DOM node and a GPU-backed buffer per frame of a resize.
 *
 * Returns null when there is no 2d context (SSR, a locked-down engine) AND when
 * the font shorthand was REJECTED — an invalid family leaves `ctx.font` at its
 * previous value, and silently measuring "10px sans-serif" would report a
 * sentence as a quarter of its real width and pick a size four times too big.
 */
function contextFor(face: Face, px: number): CanvasRenderingContext2D | null {
	if (sharedCtx === undefined) {
		sharedCtx =
			typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
	}
	if (!sharedCtx) return null;
	const want = `${face.style} ${face.weight} ${px}px ${face.family}`;
	sharedCtx.font = want;
	// The read-back is normalised (`normal` is dropped), so check the one token
	// that proves the assignment landed rather than comparing the whole string.
	return sharedCtx.font.includes(`${px}px`) ? sharedCtx : null;
}

const REF_PX = 100;
const leadingCache = new Map<string, number>();

/**
 * The tightest line box THIS face's ink actually fits in, as a multiple of the
 * size. A constant 1.22 is right for Fraunces and clips OpenDyslexic, whose
 * ascenders and descenders run well past the em box — at 320 x 98 in edit mode
 * the tops of the first line were being shaved off by the frame, and the
 * overrun probe cannot see it (the paragraph's BOX fits; it is the ink that
 * does not).
 *
 * `fontBoundingBox*` is the face's own answer to that, so the leading follows
 * the app's font axis exactly like the widths do. Cached per face: it is a
 * property of the font, not of the string or the box.
 */
export function faceLineHeight(face: Face): number {
	const key = `${face.style} ${face.weight} ${face.family}`;
	const hit = leadingCache.get(key);
	if (hit !== undefined) return hit;
	const ctx = contextFor(face, REF_PX);
	let lh = LINE_HEIGHT;
	if (ctx) {
		const m = ctx.measureText('Hxjgy');
		const asc = m.fontBoundingBoxAscent;
		const desc = m.fontBoundingBoxDescent;
		if (Number.isFinite(asc) && Number.isFinite(desc)) {
			lh = Math.min(MAX_LINE_HEIGHT, Math.max(LINE_HEIGHT, (asc + desc) / REF_PX));
		}
	}
	leadingCache.set(key, lh);
	return lh;
}

/** Drop the cached per-face leading. Call it when a webfont has finished
 *  loading: the family string is unchanged, so the cache key is too, but the
 *  metrics behind it are a different font's. */
export const resetFaceMetrics = (): void => leadingCache.clear();

/**
 * How many lines a greedy wrap puts `words` on at `px`, inside `avail`.
 *
 * `Infinity` when a single word is wider than the line: that word would either
 * overflow or be broken mid-syllable, and both are worse than a smaller size.
 * Falls back to a deliberately GENEROUS average advance when the canvas is
 * unavailable — over-estimating the text can only ever choose a smaller size,
 * which cannot clip, while under-estimating it loses a word off the bottom.
 */
export function linesAt(words: string[], face: Face, px: number, avail: number): number {
	if (!(avail > 0) || !words.length || !(px > 0)) return Infinity;
	const ctx = contextFor(face, px);
	const widthOf = ctx
		? (w: string) => ctx.measureText(w).width
		: (w: string) => w.length * 0.6 * px;
	const space = ctx ? ctx.measureText(' ').width : 0.3 * px;
	let lines = 1;
	let cur = 0;
	for (const word of words) {
		const w = widthOf(word);
		if (w > avail) return Infinity;
		if (cur === 0) cur = w;
		else if (cur + space + w <= avail) cur += space + w;
		else {
			lines++;
			cur = w;
		}
	}
	return lines;
}

/** The box a line has to live in, and the type sizes it may use. */
export interface FitLimits {
	/** Usable width in px. */
	w: number;
	/** Usable height in px. */
	h: number;
	/** Most lines this tier will read as a quote rather than as a wall of text
	 *  (DESIGN.md rule 1). Binding independently of `h`: a 124 px-wide rail has
	 *  the HEIGHT for nine lines of nine characters and none of the legibility. */
	maxLines: number;
	/** Smallest size the line stays a line at. Below this the widget shows a
	 *  shorter one instead of shrinking this one (rule 2). */
	min: number;
	/** Largest size, so a poster-sized tile gets poster-sized type without the
	 *  first word running the full width on its own. */
	max: number;
}

/** A fitted line: the size, the lines it takes at that size, and the TIGHTEST
 *  leading this face may be set at. `px === 0` means it does not fit at all and
 *  the caller should try a shorter line. */
export interface Fit {
	px: number;
	lines: number;
	/** {@link faceLineHeight} — the floor the caller's leading starts from. */
	lh: number;
}

const NO_FIT: Fit = { px: 0, lines: 0, lh: LINE_HEIGHT };

/**
 * The largest whole-pixel size at which `words` fit `lim`, and the line count
 * there — or `px: 0` when even `lim.min` overruns.
 *
 * Both constraints grow with the size (a bigger face means fewer characters per
 * line, so more lines, so more height), which makes "does it fit" monotone and
 * the search a binary one. The result is SOUND even where a face's tracking
 * makes that monotonicity approximate: `lo` is only ever moved to a size that
 * was measured and fit, so what comes back has been checked, never inferred.
 */
export function fitFontPx(words: string[], face: Face, lim: FitLimits): Fit {
	const avail = lim.w - 1;
	const room = lim.h - 1;
	const lh = faceLineHeight(face);
	if (!(avail > 0) || !(room > 0) || lim.maxLines < 1) return { ...NO_FIT, lh };
	const at = (px: number): Fit => {
		const n = linesAt(words, face, px, avail);
		return n <= lim.maxLines && n * lh * px <= room ? { px, lines: n, lh } : { ...NO_FIT, lh };
	};
	const min = Math.floor(lim.min);
	const max = Math.max(min, Math.floor(lim.max));
	let best = at(min);
	if (!best.px) return NO_FIT;
	const top = at(max);
	if (top.px) return top;
	let lo = min;
	let hi = max;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		const got = at(mid);
		if (got.px) {
			lo = mid;
			best = got;
		} else hi = mid;
	}
	return best;
}
