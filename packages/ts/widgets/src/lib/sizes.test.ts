/**
 * The tier ladder, pinned against the boards the app really renders.
 *
 * `contentTier` is a calibration, and a calibration nobody enumerates drifts the
 * first time someone "just nudges" a threshold. So this does not test the
 * function against itself: it reconstructs the board's own geometry (square
 * cells, `cellHeight = boardWidth / columns`, gridstack's margin taken off BOTH
 * sides of every axis) for every device in DESIGN.md's measurement table, and
 * asserts the tier of every box those boards can actually produce — in view mode
 * AND with the edit-mode drag pill, which is a whole list row of height.
 *
 * The geometry comes from `spanContentPx`/`BOARD_MARGIN_PX`/`EDIT_PILL_PX`, the
 * same constants the board and the dev gallery use. Hard-coding it here is how
 * the first version of this file pinned a box 8px too big on both axes and
 * called it ground truth.
 *
 * The strong claims it proves:
 *  - on a grid wide enough to hold every size token, the pixel-driven tier
 *    reproduces the token-driven `shapeOf` EXACTLY (divergences enumerated, not
 *    excused);
 *  - the pre-measure fallback is never LARGER than the tier that replaces it, on
 *    any board, at any token, in either mode — "a first paint can never be the
 *    frame that overflows", proven rather than asserted;
 *  - the tier is monotone in both axes below `rich`, `rich`'s one deliberate
 *    non-monotone edge (a banner stays a banner however long it gets) is
 *    unreachable on every board we ship, and the SHELL — the thing every widget
 *    is handed a box by — reproduces the ladder rather than shifting it by its
 *    own chrome.
 */
import { describe, expect, it } from 'vitest';
import {
	BOARD_MARGIN_PX,
	EDIT_PILL_PX,
	GRID_BY_TYPE,
	spanContentPx,
	type DashboardType
} from '@pendi/widget-sdk';
import {
	ALL_SIZES,
	ASPECT_LANDSCAPE,
	RICH_MAX_ASPECT,
	SIZE_SPANS,
	TIER_BREAKPOINTS,
	TIER_ORDER,
	contentBox,
	contentTier,
	fallbackTierOf,
	isTall,
	isWide,
	pixelDensity,
	rowsIn,
	rowsThatFit,
	shapeOf,
	tierAtLeast,
	tierAtMost,
	tierRank,
	type ContentTier
} from './sizes.js';
import { SHELL_BORDER_PX, SHELL_HEADER_PX, SHELL_PAD, shellBodyBox } from './shell-metrics.js';

interface Board {
	label: string;
	type: DashboardType;
	/** The board element's width on that device (container minus padding). */
	width: number;
}

/** DESIGN.md ▸ Widgets ▸ "The boxes are small, and they are known". */
const BOARDS: Board[] = [
	{ label: '320 phone', type: 'mobile', width: 280 },
	{ label: '360 phone', type: 'mobile', width: 320 },
	{ label: '390 phone', type: 'mobile', width: 350 },
	{ label: '430 phone', type: 'mobile', width: 390 },
	// The mobile band runs to a 767px viewport, not to 430: `getDeviceType()`
	// puts everything under 768 on the 2-column board, and `max-w-2xl px-5` caps
	// the board at 632. An iPad mini in portrait, an unfolded Fold, or a window
	// dragged to 632–767 lands here — and its 2×1 is BIGGER than a desktop 3×2.
	{ label: '744 iPad mini portrait', type: 'mobile', width: 632 },
	{ label: '834 tablet', type: 'tablet', width: 786 },
	{ label: '1440 desktop', type: 'desktop', width: 1152 }
];

const columnsOf = (b: Board) => GRID_BY_TYPE[b.type].columns;
/** Cell WIDTH is a percentage of the container, so it stays fractional. */
const cellW = (b: Board) => b.width / columnsOf(b);
/** Cell HEIGHT is set in px by the board (`Math.round(width / columns)`). */
const cellH = (b: Board) => Math.round(b.width / columnsOf(b));

const spanW = (b: Board, n: number) => spanContentPx(cellW(b), n);
const spanH = (b: Board, n: number, editing = false) =>
	spanContentPx(cellH(b), n) - (editing ? EDIT_PILL_PX : 0);

/** Every (size token → measured box) the board can hand out, per board. */
function boxesFor(b: Board, editing = false) {
	return ALL_SIZES.map((size) => {
		const span = SIZE_SPANS[size];
		// gridstack clamps a span wider than the grid; the board does the same.
		const cols = Math.min(span.w, columnsOf(b));
		return {
			size,
			clamped: cols !== span.w,
			w: spanW(b, cols),
			h: spanH(b, span.h, editing)
		};
	});
}

const round1 = (n: number) => Math.round(n * 10) / 10;

describe('the measurement table', () => {
	it('takes the gutter off BOTH sides of every axis', () => {
		// The bug this pins: gridstack insets `.grid-stack-item-content` on all
		// four sides, so a span loses 2× the margin per axis, not 1×. Getting this
		// wrong makes every documented box 8px too big — in the direction that
		// hides clipping.
		expect(spanContentPx(140, 1)).toBe(140 - 2 * BOARD_MARGIN_PX);
		expect(spanContentPx(140, 2)).toBe(2 * 140 - 2 * BOARD_MARGIN_PX);
	});

	it('reproduces the documented 1/2/3-span boxes', () => {
		const spans = BOARDS.map((b) => [
			b.label,
			round1(spanW(b, 1)),
			round1(spanW(b, 2)),
			round1(spanW(b, 3))
		]);
		expect(spans).toEqual([
			['320 phone', 124, 264, 404],
			['360 phone', 144, 304, 464],
			['390 phone', 159, 334, 509],
			['430 phone', 179, 374, 569],
			['744 iPad mini portrait', 300, 616, 932],
			// The tablet/desktop cells are fractional (196½ and 164⅗) across; the
			// board rounds the ROW height, so the heights below are whole.
			['834 tablet', 180.5, 377, 573.5],
			['1440 desktop', 148.6, 313.1, 477.7]
		]);
		expect(BOARDS.map((b) => [b.label, spanH(b, 1), spanH(b, 2), spanH(b, 3)])).toEqual([
			['320 phone', 124, 264, 404],
			['360 phone', 144, 304, 464],
			['390 phone', 159, 334, 509],
			['430 phone', 179, 374, 569],
			['744 iPad mini portrait', 300, 616, 932],
			['834 tablet', 181, 378, 575],
			['1440 desktop', 149, 314, 479]
		]);
	});

	it('takes the drag pill off the height in edit mode', () => {
		// 26px is nearly a whole list row: a layout that only fits in view mode
		// overflows the moment the user starts arranging the board.
		expect(spanH(BOARDS[0], 1, true)).toBe(124 - EDIT_PILL_PX);
		expect(spanH(BOARDS[0], 2, true)).toBe(264 - EDIT_PILL_PX);
	});
});

describe('contentTier', () => {
	it('never calls a real board cell `nano` — not even while editing', () => {
		// `nano` is a floor for previews and denser grids — if a shipped board can
		// reach it, the threshold is wrong, not the board. The smallest box the
		// board hands out is 124 × 98 (a 1×1 on a 320 phone, in edit mode).
		for (const b of BOARDS) {
			for (const editing of [false, true]) {
				for (let w = 1; w <= columnsOf(b); w++) {
					for (let h = 1; h <= 3; h++) {
						expect(
							contentTier(spanW(b, w), spanH(b, h, editing)),
							`${b.label} ${w}×${h}${editing ? ' editing' : ''}`
						).not.toBe('nano');
					}
				}
			}
		}
		expect(spanH(BOARDS[0], 1, true)).toBe(98);
		expect(98).toBeGreaterThan(TIER_BREAKPOINTS.nanoH);
	});

	it('agrees with shapeOf on every size token, on a grid wide enough to hold them', () => {
		// Tablet (4 col) and desktop (7 col) fit all nine tokens, so the token's
		// intended shape and the measured pixels must land on the same tier.
		for (const b of BOARDS.filter((x) => columnsOf(x) >= 3)) {
			for (const { size, w, h } of boxesFor(b)) {
				expect(contentTier(w, h), `${b.label} ${size}`).toBe(shapeOf(size));
			}
		}
	});

	it('agrees with shapeOf for every phone-fitting token except the tower', () => {
		// A 2-column phone can only hold spans up to 2 wide; gridstack clamps the
		// rest. Of the tokens that fit, only `tower` (2×3) is small enough on a
		// narrow phone to fall short of `rich` — enumerated below rather than
		// excused. The 744 board is excluded and pinned separately: its cells are
		// so much larger that the token's intended shape stops being the answer.
		for (const b of BOARDS.filter((x) => columnsOf(x) === 2 && x.width < 632)) {
			for (const { size, clamped, w, h } of boxesFor(b)) {
				if (clamped || size === 'tower') continue;
				expect(contentTier(w, h), `${b.label} ${size}`).toBe(shapeOf(size));
			}
		}
	});

	it('reads the 744 mobile board by its PIXELS, not by its token', () => {
		// The row the first version of the measurement table left out. This is
		// still `getDeviceType()`'s 2-column MOBILE board, but a 1×1 on it is
		// 300 × 300 — bigger than a desktop 2×2 — so every token reads a tier or
		// two above its shape. A `tile` here is not a thumbnail, and a widget that
		// renders its micro layout leaves 70% of the box dead (rule 3).
		const b = BOARDS.find((x) => x.width === 632)!;
		const tiers = Object.fromEntries(
			boxesFor(b).map(({ size, w, h }) => [size, contentTier(w, h)])
		);
		expect(tiers).toEqual({
			tile: 'card', //  300 × 300
			wide: 'card', //  616 × 300 — 2.05:1, capped off `rich` by the aspect ceiling
			tall: 'card', //  300 × 616
			block: 'rich', //  616 × 616
			banner: 'card', // clamped to 2 cols → 616 × 300
			column: 'card', // 300 × 932 — 3.1:1
			panel: 'rich', //  clamped to 2 cols → 616 × 616
			tower: 'rich', //  616 × 932
			canvas: 'rich' //  clamped to 2 cols → 616 × 932
		});
	});

	it('caps `rich` on aspect: a long, short box is a banner, not a panel', () => {
		// The failure this exists to stop, on the same board as the bug report: a
		// mobile 2×1 at a 744 viewport is 616 × 300, which clears both `rich`
		// minimums. Without the ceiling every `wide`/`banner` widget would paint
		// the fullest panel layout inside a 2:1 strip.
		expect(contentTier(616, 300)).toBe('card');
		expect(616 / 300).toBeGreaterThan(RICH_MAX_ASPECT);
		// …while the shapes `rich` is FOR keep it, with room to spare.
		const panel = { w: 573.5, h: 378 }; // 834 tablet 3×2
		const tower = { w: 313.1, h: 479 }; // 1440 desktop 2×3
		expect(contentTier(panel.w, panel.h)).toBe('rich');
		expect(contentTier(tower.w, tower.h)).toBe('rich');
		expect(contentTier(616, 616)).toBe('rich'); // 744 mobile 2×2 (canvas-ish)
		expect(round1(panel.w / panel.h)).toBe(1.5);
		expect(round1(tower.h / tower.w)).toBe(1.5);
		// A mobile 2×1 is `2c − 16` by `c − 16`, whose ratio EXCEEDS 2 for every
		// cell size — so no mobile board width, present or future, can make one
		// `rich`. That is the guarantee, not the single 744 example above.
		for (let cell = 100; cell <= 800; cell += 7) {
			const w = spanContentPx(cell, 2);
			const h = spanContentPx(cell, 1);
			expect(contentTier(w, h), `mobile 2×1 at cell ${cell}`).not.toBe('rich');
		}
	});

	it('puts the ceiling clear of the edit pill, which is why it is not 2', () => {
		// The obvious ceiling is 2:1 and it is WRONG: the boundary would sit INSIDE
		// the 26px the drag pill takes, so a 744-board `tall` would be `card` at
		// rest and `rich` the moment the user started arranging — a SHRINKING box
		// promoted to the fullest layout, the exact failure the ladder prevents.
		//
		// This pins the window rather than the choice: the ceiling has to be above
		// the longest box that must still be `rich` and below the shortest that
		// must not, and 26px of pill has to fit in the gap on both sides.
		let mustBeRich = 0; // longest 3×2 / 2×3 that still has to reach `rich`
		let mustNotBeRich = Infinity; // shortest 1×2 / 2×1 that must stay `card`
		for (let cell = 100; cell <= 1200; cell++) {
			for (const editing of [false, true]) {
				const pill = editing ? EDIT_PILL_PX : 0;
				for (const [a, b] of [
					[3, 2],
					[2, 3]
				]) {
					const w = spanContentPx(cell, a);
					const h = spanContentPx(cell, b) - pill;
					if (Math.min(w, h) < TIER_BREAKPOINTS.richShort) continue;
					if (Math.max(w, h) < TIER_BREAKPOINTS.richLong) continue;
					mustBeRich = Math.max(mustBeRich, Math.max(w, h) / Math.min(w, h));
				}
				for (const [a, b] of [
					[1, 2],
					[2, 1]
				]) {
					const w = spanContentPx(cell, a);
					const h = spanContentPx(cell, b) - pill;
					if (Math.min(w, h) < TIER_BREAKPOINTS.richShort) continue;
					if (Math.max(w, h) < TIER_BREAKPOINTS.richLong) continue;
					mustNotBeRich = Math.min(mustNotBeRich, Math.max(w, h) / Math.min(w, h));
				}
			}
		}
		expect(round1(mustBeRich)).toBe(1.7); // a 3×2 panel with the pill: 1.668
		expect(round1(mustNotBeRich)).toBe(2); // a 1×2 with the pill: 1.964
		expect(RICH_MAX_ASPECT).toBeGreaterThan(mustBeRich);
		expect(RICH_MAX_ASPECT).toBeLessThan(mustNotBeRich);
		// …and with clearance, not by a hair: a couple of pixels of board width
		// must not be able to move a widget across it.
		expect(RICH_MAX_ASPECT / mustBeRich).toBeGreaterThan(1.05);
		expect(mustNotBeRich / RICH_MAX_ASPECT).toBeGreaterThan(1.05);
	});

	it('pins the phone 1×1 and 2×1 boxes that caused the bug', () => {
		// The old `pixelDensity` called both of these "full" and every widget
		// rendered its largest layout inside them.
		expect(contentTier(124, 124)).toBe('micro');
		expect(contentTier(159, 159)).toBe('micro');
		expect(contentTier(179, 179)).toBe('micro');
		expect(contentTier(264, 124)).toBe('strip');
		expect(contentTier(374, 179)).toBe('strip');
		expect(pixelDensity(264, 124)).toBe('compact');
	});

	it('demotes a 2×3 tower to `card` on the phones where it really is smaller', () => {
		// 264×404 on a 320 phone has neither a 432 long side nor the room the
		// extras assume; 304×464 on a 360 phone does. This is the whole point of
		// measuring instead of trusting the token.
		const towerTier = (b: Board, editing = false) => contentTier(spanW(b, 2), spanH(b, 3, editing));
		expect(towerTier(BOARDS[0])).toBe('card'); // 320 → 264×404
		expect(towerTier(BOARDS[1])).toBe('rich'); // 360 → 304×464
		expect(towerTier(BOARDS[2])).toBe('rich'); // 390 → 334×509
		expect(towerTier(BOARDS[3])).toBe('rich'); // 430 → 374×569
		// …and the thresholds clear the 26px pill, so arranging the board does not
		// flip the smallest `rich` on the smallest phone that has one.
		expect(towerTier(BOARDS[1], true)).toBe('rich'); // 304×438
	});

	it('is monotone in both axes below `rich`, so a box that shrinks can only demote', () => {
		// Why it matters: the edit pill, a narrower window and a smaller size token
		// all only ever REMOVE pixels. If the tier could rise as the box shrank, a
		// widget could be handed a larger layout for a smaller box — the exact
		// failure this ladder exists to prevent. Checked on a grid dense enough to
		// straddle every threshold.
		//
		// Capped at `card`, because `rich`'s aspect ceiling is deliberately NOT
		// monotone in a single axis (see the next test): everything below it is
		// pure threshold comparison and monotone without exception.
		const cap = (t: ContentTier) => (tierAtMost(t, 'card') ? t : 'card');
		const axis = [40, 80, 99, 100, 124, 179, 223, 224, 264, 304, 404, 432, 464, 575, 900];
		for (const w of axis) {
			for (const h of axis) {
				const here = tierRank(cap(contentTier(w, h)));
				for (const smaller of axis.filter((x) => x < w)) {
					expect(
						tierRank(cap(contentTier(smaller, h))),
						`${smaller}×${h} vs ${w}×${h}`
					).toBeLessThanOrEqual(here);
				}
				for (const smaller of axis.filter((x) => x < h)) {
					expect(
						tierRank(cap(contentTier(w, smaller))),
						`${w}×${smaller} vs ${w}×${h}`
					).toBeLessThanOrEqual(here);
				}
			}
		}
	});

	it('has exactly one non-monotone edge, and no shipped board can reach it', () => {
		// The cost of the aspect ceiling, stated rather than hidden: at a fixed
		// short side, growing the LONG side eventually demotes `rich` → `card`.
		// That IS the intended reading — a 3:1 box is a banner however long it
		// gets — but it means "a bigger box is never a smaller tier" only holds
		// where a real board can put you.
		expect(contentTier(464, 304)).toBe('rich'); // 1.53:1 — a tower
		expect(contentTier(900, 304)).toBe('card'); // 2.96:1 — a banner

		// So prove the property that actually protects a user: on every board we
		// ship, at every token, SHRINKING never promotes. Three ways a box shrinks:
		for (const b of BOARDS) {
			// 1. the edit-mode drag pill takes 26px of height.
			for (const { size, w, h } of boxesFor(b)) {
				const edit = boxesFor(b, true).find((x) => x.size === size)!;
				expect(
					tierRank(contentTier(edit.w, edit.h)),
					`${b.label} ${size} editing`
				).toBeLessThanOrEqual(tierRank(contentTier(w, h)));
			}
			// 2. a smaller span, in either axis. Only spans a TOKEN can produce —
			//    `SIZE_SPANS` tops out at 3 columns, so a 4-wide span on a tablet is
			//    not a box any widget can be handed however many columns the grid has.
			const maxSpanW = Math.min(columnsOf(b), 3);
			for (const editing of [false, true]) {
				for (let w = 1; w <= maxSpanW; w++) {
					for (let h = 1; h <= 3; h++) {
						const here = tierRank(contentTier(spanW(b, w), spanH(b, h, editing)));
						if (w > 1)
							expect(
								tierRank(contentTier(spanW(b, w - 1), spanH(b, h, editing))),
								`${b.label} ${w - 1}×${h} vs ${w}×${h}`
							).toBeLessThanOrEqual(here);
						if (h > 1)
							expect(
								tierRank(contentTier(spanW(b, w), spanH(b, h - 1, editing))),
								`${b.label} ${w}×${h - 1} vs ${w}×${h}`
							).toBeLessThanOrEqual(here);
					}
				}
			}
		}
		// 3. a narrower window. Every mobile board width the `max-w-2xl px-5`
		//    container can produce, one pixel at a time, at every span.
		for (let w = 1; w <= 2; w++) {
			for (let h = 1; h <= 3; h++) {
				let prev = -1;
				for (let board = 240; board <= 632; board++) {
					const cell = board / 2;
					const t = tierRank(
						contentTier(spanContentPx(cell, w), spanContentPx(Math.round(cell), h))
					);
					expect(t, `mobile board ${board} ${w}×${h}`).toBeGreaterThanOrEqual(prev);
					prev = t;
				}
			}
		}
	});

	it('bottoms out below any cell the board can produce', () => {
		expect(contentTier(96, 96)).toBe('nano');
		expect(contentTier(300, 64)).toBe('nano');
	});
});

describe('the pre-measure fallback', () => {
	it('falls back rather than guessing large before the box is measured', () => {
		expect(contentTier(0, 0)).toBe('micro');
		expect(contentTier(320, 0)).toBe('micro');
		expect(contentTier(0, 320, 'card')).toBe('card');
		expect(contentTier(0, 0, fallbackTierOf('block'))).toBe('card');
		// Never the largest layout on the first frame (rule 6's counterpart).
		expect(pixelDensity(0, 0)).toBe('compact');
	});

	it('never resolves to `rich`, whatever the token claims', () => {
		// `shapeOf('tower')` is `rich`, and a 2×3 tower IS placeable on a
		// 2-column phone board, where it measures 264×404 — so passing the raw
		// shape paints the fullest layout inside the narrowest two-cell box on the
		// board. The cap is what makes the fallback safe.
		for (const size of ALL_SIZES) {
			expect(fallbackTierOf(size), size).not.toBe('rich');
			expect(contentTier(0, 0, fallbackTierOf(size)), size).not.toBe('rich');
		}
		expect(shapeOf('tower')).toBe('rich');
		expect(fallbackTierOf('tower')).toBe('card');
	});

	it('is never LARGER than the tier that replaces it — every board, every token', () => {
		// The strong form of "a first paint can never be the frame that overflows".
		for (const b of BOARDS) {
			for (const editing of [false, true]) {
				for (const { size, w, h } of boxesFor(b, editing)) {
					expect(
						tierRank(fallbackTierOf(size)),
						`${b.label} ${size}${editing ? ' editing' : ''}`
					).toBeLessThanOrEqual(tierRank(contentTier(w, h)));
				}
			}
		}
	});
});

describe('the tier ordering', () => {
	it('is total, ascending, and matches TIER_ORDER', () => {
		const ranks = TIER_ORDER.map(tierRank);
		expect(ranks).toEqual([0, 1, 2, 3, 4, 5]);
	});

	it('lets a widget ask for "at least this much room"', () => {
		for (const t of TIER_ORDER) {
			expect(tierAtLeast(t, 'nano')).toBe(true);
			expect(tierAtLeast(t, t)).toBe(true);
		}
		expect(tierAtLeast('micro', 'card')).toBe(false);
		expect(tierAtLeast('strip', 'card')).toBe(false);
		expect(tierAtLeast('rich', 'card')).toBe(true);
	});

	it('answers width and height with the axis flags, never with the ladder', () => {
		// The trap, pinned: `rail` outranks `strip` (it can stack rows), but it is
		// the NARROWEST box on the board. A widget asking "have I room for a label
		// beside the value?" with `tierAtLeast(t, 'strip')` gets a yes inside
		// 124px. `isWide` is the question it meant to ask.
		expect(tierAtLeast('rail', 'strip')).toBe(true);
		expect(isWide('rail')).toBe(false);
		expect(isTall('rail')).toBe(true);
		expect(isWide('strip')).toBe(true);
		expect(isTall('strip')).toBe(false);
		// `nano` and `micro` are one cell in BOTH axes, so both flags are false —
		// which is the safe answer, and the reason a widget reads the flags instead
		// of inferring width from a rank.
		expect([isWide('nano'), isTall('nano'), isWide('micro'), isTall('micro')]).toEqual([
			false,
			false,
			false,
			false
		]);
		for (const t of TIER_ORDER) {
			if (tierAtLeast(t, 'card')) expect(isWide(t) && isTall(t), t).toBe(true);
		}
	});

	it('keeps the flags on a measured box in step with the tier', () => {
		for (const b of BOARDS) {
			for (const { size, w, h } of boxesFor(b)) {
				const box = contentBox(w, h);
				expect(box.wide, `${b.label} ${size} wide`).toBe(isWide(box.tier));
				expect(box.tall, `${b.label} ${size} tall`).toBe(isTall(box.tier));
			}
		}
		// Pre-measure there is nothing to measure, so the flags follow the tier and
		// the aspect reads square rather than NaN.
		expect(contentBox(0, 0)).toEqual({
			w: 0,
			h: 0,
			tier: 'micro',
			wide: false,
			tall: false,
			aspect: 1,
			landscape: false,
			portrait: false
		});
		expect(contentBox(0, 0, 'card')).toEqual({
			w: 0,
			h: 0,
			tier: 'card',
			wide: true,
			tall: true,
			aspect: 1,
			landscape: false,
			portrait: false
		});
	});
});

describe('the aspect facts', () => {
	it('answers orientation from ONE threshold, in both directions', () => {
		// The API those eleven `cw / ch > 1.9` / `> 1.6` branches were reaching
		// for. Balanced is a real answer: both flags false.
		const strip = contentBox(264, 124);
		expect(strip.landscape).toBe(true);
		expect(strip.portrait).toBe(false);
		const rail = contentBox(124, 264);
		expect(rail.portrait).toBe(true);
		expect(rail.landscape).toBe(false);
		const square = contentBox(264, 264);
		expect([square.landscape, square.portrait]).toEqual([false, false]);
		expect(square.aspect).toBe(1);
		// Exactly at the threshold counts, and the mirror is the reciprocal — so
		// no box is both, and rotating a box swaps the two.
		expect(contentBox(140 * ASPECT_LANDSCAPE, 140).landscape).toBe(true);
		expect(contentBox(140, 140 * ASPECT_LANDSCAPE).portrait).toBe(true);
		for (const b of BOARDS) {
			for (const { size, w, h } of boxesFor(b)) {
				const box = contentBox(w, h);
				expect(box.landscape && box.portrait, `${b.label} ${size}`).toBe(false);
				expect(box.aspect).toBeCloseTo(w / h, 6);
			}
		}
	});
});

describe('the box the SHELL hands `children`', () => {
	// The defect this exists to catch: the shell measures TWO boxes and used to
	// derive the tier from the inner one. `TIER_BREAKPOINTS` is calibrated against
	// the CELL, so a body that has already lost a border, two paddings and a
	// header reads a whole tier or two low — on a 320 phone `tall` and `column`
	// reported `nano`, and on a desktop `panel` and `tower` never reached `rich`.
	// A widget obeying the documented ladder would then render ONE NUMBER inside a
	// 98 × 356 box.
	//
	// So this reconstructs the shell's own chrome — from the shell's own exported
	// constants, never a copy — and asserts against the CELL's tier.
	const shellBox = (frameW: number, frameH: number, headerFrom: ContentTier = 'strip') => {
		const tier = contentTier(frameW, frameH);
		const header = tier !== 'nano' && tierAtLeast(tier, headerFrom);
		const body = shellBodyBox(frameW, frameH, tier, { header });
		return {
			tier,
			header,
			body,
			box: contentBox(body.w, body.h, 'micro', { w: frameW, h: frameH })
		};
	};

	it('is the CELL’s tier, at every board and token, in both modes', () => {
		for (const b of BOARDS) {
			for (const editing of [false, true]) {
				for (const { size, w, h } of boxesFor(b, editing)) {
					const { box } = shellBox(w, h);
					expect(box.tier, `${b.label} ${size}${editing ? ' editing' : ''}`).toBe(
						contentTier(w, h)
					);
					// …and the axis flags follow the cell too, so `box.tall` cannot say
					// "no rows" inside a box the ladder just called `card`.
					expect(box.wide, `${b.label} ${size} wide`).toBe(isWide(box.tier));
					expect(box.tall, `${b.label} ${size} tall`).toBe(isTall(box.tier));
				}
			}
		}
	});

	it('never hands a real board cell `nano`', () => {
		// The direct form of the bug: `contentBox(bodyW, bodyH)` made a 320-phone
		// `tall` (124 × 264 cell → 98 × 208 body) `nano` — ONE GLYPH, no header —
		// and a `block` `strip`.
		for (const b of BOARDS) {
			for (const editing of [false, true]) {
				for (const { size, w, h } of boxesFor(b, editing)) {
					expect(shellBox(w, h).box.tier, `${b.label} ${size}`).not.toBe('nano');
				}
			}
		}
		// The specific numbers, so a regression names itself.
		expect(contentTier(98, 208)).toBe('nano'); // what the BODY measures
		expect(shellBox(124, 264).box.tier).toBe('rail'); // what the widget is told
	});

	it('keeps the pre-measure fallback at or below the tier that replaces it', () => {
		for (const b of BOARDS) {
			for (const editing of [false, true]) {
				for (const { size, w, h } of boxesFor(b, editing)) {
					expect(
						tierRank(fallbackTierOf(size)),
						`${b.label} ${size}${editing ? ' editing' : ''}`
					).toBeLessThanOrEqual(tierRank(shellBox(w, h).box.tier));
				}
			}
		}
	});

	it('still leaves the body room for at least one row, everywhere', () => {
		// The body's PIXELS are still the body's — the point of the fix is that the
		// tier comes from the frame, not that the chrome is free. The smallest box
		// the board hands out is 124 × 98, and one row has to survive it.
		for (const b of BOARDS) {
			for (const editing of [false, true]) {
				for (const { size, w, h } of boxesFor(b, editing)) {
					const { box } = shellBox(w, h);
					expect(box.w, `${b.label} ${size} body width`).toBeGreaterThan(0);
					expect(box.h, `${b.label} ${size} body height`).toBeGreaterThan(0);
					expect(rowsIn(box), `${b.label} ${size} rows`).toBeGreaterThanOrEqual(1);
				}
			}
		}
	});

	it('reserves the chrome it actually renders', () => {
		// A 320-phone `block` is a 264px cell: 12px of padding and a 1px border a
		// side, and a 26px header row.
		const pad = SHELL_PAD.card.px;
		const body = shellBodyBox(264, 264, 'card', { header: true });
		expect(body.w).toBe(264 - 2 * (pad + SHELL_BORDER_PX));
		expect(body.h).toBe(264 - 2 * (pad + SHELL_BORDER_PX) - SHELL_HEADER_PX.card);
		// `bare` drops the padding but not the border — a widget painting edge to
		// edge still lives inside the frame.
		expect(shellBodyBox(264, 264, 'card', { bare: true }).w).toBe(264 - 2 * SHELL_BORDER_PX);
	});
});

describe('rowsThatFit', () => {
	it('counts only rows that fit WHOLE, gaps included', () => {
		// 3 rows of 16 with a 4px gap need 16·3 + 4·2 = 56.
		expect(rowsThatFit(56, 16, 4)).toBe(3);
		expect(rowsThatFit(55, 16, 4)).toBe(2);
		expect(rowsThatFit(16, 16, 4)).toBe(1);
		expect(rowsThatFit(15, 16, 4)).toBe(0);
	});

	it('never returns a negative or NaN count', () => {
		// `list.slice(0, rowsThatFit(...))` has to be safe on the pre-measure frame.
		expect(rowsThatFit(0, 16)).toBe(0);
		expect(rowsThatFit(-40, 16)).toBe(0);
		expect(rowsThatFit(100, 0)).toBe(0);
		expect(rowsThatFit(Number.NaN, 16)).toBe(0);
	});

	it('budgets clamped text lines with no gap', () => {
		// A `line-clamp-3` paragraph is one flow: budgeting `gap-1` between its
		// lines under-counts by a whole line inside a phone tile.
		expect(rowsThatFit(48, 16, 0)).toBe(3);
		expect(rowsThatFit(48, 16)).toBe(2);
	});
});

describe('rowsIn', () => {
	it('subtracts the widget’s own chrome ONCE, from the body it was given', () => {
		// The trap rule 2 used to set: `box.h` is the WHOLE body, and every
		// first-party widget puts fixed chrome in it (an add-input, a hero, a
		// legend). Following the law literally re-introduced the overflow.
		const box = contentBox(264, 264); // a 320-phone block
		expect(rowsIn(box)).toBe(rowsThatFit(box.h, 20, 4));
		expect(rowsIn(box, { reserve: 40 })).toBe(rowsThatFit(box.h - 40, 20, 4));
		expect(rowsIn(box, { reserve: 40 })).toBeLessThan(rowsIn(box));
	});

	it('defaults the row height to the box’s own tier', () => {
		expect(rowsIn(contentBox(264, 264))).toBe(rowsThatFit(264, 20, 4)); // card → 20
		expect(rowsIn(contentBox(124, 264))).toBe(rowsThatFit(264, 16, 4)); // rail → 16
		expect(rowsIn(contentBox(264, 264), { rowPx: 36 })).toBe(rowsThatFit(264, 36, 4));
	});

	it('never returns a negative count, however big the reserve', () => {
		const box = contentBox(124, 124);
		expect(rowsIn(box, { reserve: 10_000 })).toBe(0);
	});
});
