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

/**
 * The narrowest MEASURE a line may be set at, in characters — averaged over the
 * lines the text really wrapped onto, not over a guess about the face.
 *
 * Every other bound in {@link fitFontPx} is about the box: does the ink
 * overrun, does the line count read as a wall. None of them is about the LINE,
 * and a tall narrow box is where that gap opens up — a 153 px column with
 * 480 px of height under it takes 43 px type happily, because 43 px type
 * overruns neither bound. What it sets is "Good / morning, / Ash. / There's /
 * studio time": seven characters a line, one sentence broken into a ladder of
 * single words. The tile then reads as a list of fragments, which is the
 * opposite of what it is for.
 *
 * 12 is ~2.2 words at English's ~5.5 characters plus a space, so the eye reads
 * phrases rather than words. `text-wrap: balance` evens the rendered lines to
 * within a word of each other, which is what makes the AVERAGE the thing you
 * actually see rather than a number hiding one three-character line.
 *
 * WHY 12 AND NOT 14, measured rather than argued. The number trades against
 * rule 3 (fill the box) and the two meet on the 1x3 phone column, where a 77
 * character sentence is set in a 153 px measure with ~480 px of height under
 * it. Every line is `chars / minChars` of the block, so the block can be at
 * most `chars · W · lead / (minChars² · advance)` tall — quadratic in the
 * measure, which is why one step of it moves the fill so far. Rendered, at the
 * 390 and 430 columns:
 *
 *   minChars   set at   lines   real measure   fill   dead band
 *   (none)     25 px      8      9.6 chars     74%      11%      ← the finding
 *   12         20 px      6     12.8 chars     62%      25%
 *   14         17 px      5     15.4 chars     56%      31%
 *
 * 14 lands ON the audit's underfill bar (`UNDERFILL_MIN` = 0.55) — a widget one
 * rounding step from a rule 3 violation, and 17 px type in a 179 x 569 tile. 12
 * takes the measure from 1.7 words a line to 2.3 and keeps 7 points of fill in
 * hand. The boxes that can afford more already get more (a 616 x 300 strip sets
 * 19 characters, a 574 x 181 banner 26) — this is a FLOOR, not a target.
 *
 * It never costs legibility: where a box is too narrow to afford the measure at
 * all, {@link fitFontPx} keeps the line count the smallest legible size needs
 * instead (see `measureCap` there), so the constraint can only ever make type
 * that was too big smaller — never make a line unreadable, and never make a
 * candidate unfittable that would have fitted without it.
 */
export const MIN_CHARS_PER_LINE = 12;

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
	/** Narrowest MEASURE the line may be set at, averaged over the lines it
	 *  wraps onto — see {@link MIN_CHARS_PER_LINE}. Omit (or 0) for no floor. */
	minChars?: number;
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
 * All three constraints tighten with the size — a bigger face means fewer
 * characters per line, so more lines, so more height and a narrower measure —
 * which makes "does it fit" monotone and the search a binary one. The result is
 * SOUND even where a face's tracking makes that monotonicity approximate: `lo`
 * is only ever moved to a size that was measured and fit, so what comes back
 * has been checked, never inferred.
 */
export function fitFontPx(words: string[], face: Face, lim: FitLimits): Fit {
	const avail = lim.w - 1;
	const room = lim.h - 1;
	const lh = faceLineHeight(face);
	if (!(avail > 0) || !(room > 0) || lim.maxLines < 1) return { ...NO_FIT, lh };
	const min = Math.floor(lim.min);
	const max = Math.max(min, Math.floor(lim.max));

	// THE MEASURE, expressed as a line count — because that is exactly what it
	// is. A text of `chars` characters averages `chars / n` per line, so "at
	// least `minChars` a line" is "at most `chars / minChars` lines", with no
	// estimate of the face's advance anywhere in it. That matters: the obvious
	// alternative (a size ceiling from an average advance) was measured against
	// this widget's own copy and ran 13% narrow, because a sample sentence's
	// letter mix is not the sentence being set — and greedy wrapping leaves a
	// ragged tail the average knows nothing about. This asks the wrap itself.
	const chars = words.reduce((n, w) => n + w.length, 0) + Math.max(0, words.length - 1);
	const measureCap =
		lim.minChars && lim.minChars > 0
			? Math.max(1, Math.floor(chars / lim.minChars))
			: Number.POSITIVE_INFINITY;
	// ...but never below what the SMALLEST LEGIBLE size already needs. A 98 px
	// column cannot hold twelve characters at 15 px in any face the app ships,
	// and enforcing the measure there would reject every candidate in the pool and
	// drop the widget through to its 8 px last resort — losing the measure AND
	// the legibility. Where the floor is unaffordable the box keeps what it had,
	// which also means this constraint can never turn a fit into a non-fit.
	const floorLines = linesAt(words, face, min, avail);
	const maxLines = Math.min(lim.maxLines, Math.max(floorLines, measureCap));

	const at = (px: number): Fit => {
		const n = linesAt(words, face, px, avail);
		return n <= maxLines && n * lh * px <= room ? { px, lines: n, lh } : { ...NO_FIT, lh };
	};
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
