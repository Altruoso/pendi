import { describe, it, expect } from 'vitest';
import {
	DEFAULT_FACE,
	MIN_CHARS_PER_LINE,
	fitFontPx,
	linesAt,
	wordsOf,
	type FitLimits
} from './fit.js';
import { WARM_LINES } from './lines.js';

/**
 * The MEASURE floor, proved rather than asserted.
 *
 * The claim in `fit.ts` that earns the constraint its place is a safety one —
 * "it can only ever make type that was too big smaller, never make a line
 * unreadable, and never make a candidate unfittable that would have fitted
 * without it". An author is the last person able to audit their own safety
 * claim, so it is enumerated here over every box the board can hand out rather
 * than demonstrated on a case or two.
 *
 * There is no canvas under vitest, so `linesAt` takes its documented fallback
 * (a generous fixed advance). That is the right substrate for this file: what
 * is under test is the constraint's ARITHMETIC and its interaction with the
 * other two bounds, none of which know what a font is. The face-dependent half
 * — that the wrap the fitter simulates is the wrap the browser performs — is
 * measured in the browser by the gallery probe, not here.
 */

/** The real content boxes, from DESIGN.md's board table: `n × cell − 2 × margin`
 *  less the shell's border and padding, at rest and with the edit pill. */
const BOXES: Array<{ name: string; w: number; h: number }> = [
	{ name: '320 tile', w: 106, h: 106 },
	{ name: '320 tile editing', w: 106, h: 80 },
	{ name: '320 wide', w: 242, h: 102 },
	{ name: '320 tall', w: 98, h: 238 },
	{ name: '320 block', w: 238, h: 238 },
	{ name: '320 column', w: 98, h: 378 },
	{ name: '320 tower', w: 238, h: 378 },
	{ name: '390 tile', w: 141, h: 141 },
	{ name: '390 column', w: 133, h: 483 },
	{ name: '430 tile', w: 161, h: 161 },
	{ name: '430 tall', w: 153, h: 348 },
	{ name: '430 column', w: 153, h: 543 },
	{ name: '430 tower', w: 348, h: 543 },
	{ name: '744 tile', w: 274, h: 274 },
	{ name: '744 wide', w: 590, h: 274 },
	{ name: '744 column', w: 274, h: 906 },
	{ name: '744 tower', w: 582, h: 898 },
	{ name: 'desktop banner', w: 452, h: 123 },
	{ name: 'desktop canvas', w: 452, h: 453 }
];

/** Every string the tile can be handed: Pendi's own vocabulary, a day's
 *  guidance (the long one, and the case the finding was filed against), and a
 *  web quote. */
const TEXTS: string[] = [
	...WARM_LINES,
	"Good morning, Ash. There's studio time before lunch and the evening is yours.",
	'Rest.',
	'The only way out is through, and the only way through is one honest hour at a time.'
];

const limitsFor = (w: number, h: number, minChars: number): FitLimits => ({
	w,
	h,
	// The widget's own budget shape: a floor from the tier, a ceiling from the
	// height. Deliberately generous, so what binds in this file is the measure.
	maxLines: 10,
	min: 15,
	max: Math.min(84, h / 2),
	minChars
});

const every = (fn: (box: (typeof BOXES)[number], text: string) => void) => {
	for (const box of BOXES) for (const text of TEXTS) fn(box, text);
};

describe('the measure floor', () => {
	it('never turns a fit into a non-fit', () => {
		every((box, text) => {
			const words = wordsOf(text);
			const free = fitFontPx(words, DEFAULT_FACE, limitsFor(box.w, box.h, 0));
			const held = fitFontPx(words, DEFAULT_FACE, limitsFor(box.w, box.h, MIN_CHARS_PER_LINE));
			expect(held.px > 0, `${box.name} · ${text}`).toBe(free.px > 0);
		});
	});

	it('never sets the type LARGER than it would without the floor', () => {
		every((box, text) => {
			const words = wordsOf(text);
			const free = fitFontPx(words, DEFAULT_FACE, limitsFor(box.w, box.h, 0));
			const held = fitFontPx(words, DEFAULT_FACE, limitsFor(box.w, box.h, MIN_CHARS_PER_LINE));
			expect(held.px, `${box.name} · ${text}`).toBeLessThanOrEqual(free.px);
		});
	});

	it('holds the measure wherever the box can afford it', () => {
		every((box, text) => {
			const words = wordsOf(text);
			const lim = limitsFor(box.w, box.h, MIN_CHARS_PER_LINE);
			const held = fitFontPx(words, DEFAULT_FACE, lim);
			if (!held.px) return;
			const chars = text.length;
			if (chars / held.lines >= MIN_CHARS_PER_LINE) return;
			// Short of the floor is only ever allowed where the SMALLEST legible
			// size is already short of it — i.e. the box cannot afford the measure,
			// and giving it up is the documented degradation. Anything else is the
			// constraint failing to bind.
			const atFloor = linesAt(words, DEFAULT_FACE, Math.floor(lim.min), lim.w - 1);
			expect(chars / atFloor, `${box.name} · ${text}`).toBeLessThan(MIN_CHARS_PER_LINE);
		});
	});

	it('is off at 0, so the last-resort branch keeps its old behaviour', () => {
		// The widget drops `min` to 8 when nothing in the pool fits; the measure
		// has to drop with it, or "nothing fits" becomes an underfilled tile.
		const words = wordsOf('Your pace is the right pace.');
		const box = { w: 106, h: 80 };
		const off = fitFontPx(words, DEFAULT_FACE, { ...limitsFor(box.w, box.h, 0), min: 8 });
		const on = fitFontPx(words, DEFAULT_FACE, {
			...limitsFor(box.w, box.h, MIN_CHARS_PER_LINE),
			min: 8
		});
		expect(off.px).toBeGreaterThan(0);
		expect(off.px).toBeGreaterThanOrEqual(on.px);
	});

	it('leaves a line that already reads at a comfortable measure alone', () => {
		// A 590 x 274 mobile 2x1 sets the day's guidance at ~19 characters a line
		// with no help from the floor; the floor must not cost it anything.
		const words = wordsOf(
			"Good morning, Ash. There's studio time before lunch and the evening is yours."
		);
		const free = fitFontPx(words, DEFAULT_FACE, limitsFor(590, 274, 0));
		const held = fitFontPx(words, DEFAULT_FACE, limitsFor(590, 274, MIN_CHARS_PER_LINE));
		expect(held.px).toBe(free.px);
		expect(held.lines).toBe(free.lines);
	});
});
