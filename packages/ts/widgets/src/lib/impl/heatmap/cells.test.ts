// `gridFit` is the only thing standing between the tracker widget and DESIGN.md
// rule 6, and it is the one property the widget harness CANNOT check.
//
// The gallery's underfill probe measures the bounding box of a tile's content and
// flags it under 55% of the cell. That box is stretched to the full width by the
// header and the hero, so a grid centred inside its region with a 268px band of
// nothing above it scans perfectly clean — which is exactly what shipped: seven
// boxes at 0 violations and, measured off the PNGs, 13–27% ink. An interior gap is
// invisible to a bounding box, so it has to be proved here instead.
//
// Hence a coverage test rather than an overflow test: for every arrangement it
// returns, the painted grid must both FIT inside its region (rule 1) and FILL it
// (rule 6).
import { describe, expect, it } from 'vitest';
import {
	gridFit,
	GRID_GAP_PX,
	GRID_MAX_CELL_ASPECT,
	GRID_MAX_CELL_PX,
	GRID_MIN_CELL_PX,
	GRID_MIN_WEEKS,
	gridSpanPx,
	weekColumns
} from './cells.js';

/** The three windows the widget's config offers, as week counts. */
const WINDOWS = { month: 5, quarter: 14, year: 53 };

/**
 * Chart regions the real board actually produces, measured off the audited PNGs:
 * the box the widget hands `HeatmapGrid` after the shell's border/padding/header
 * and the widget's own hero (and summary line) have come out.
 *
 * Approximate by a pixel or two on purpose — the header's exact height depends on
 * the loaded face — which is why the floor below is a floor and not an equality.
 */
const REGIONS: [name: string, w: number, h: number, labels: boolean][] = [
	// (The 320-phone tile is absent on purpose: at 106 × 55 there is no legible
	// grid at all, and the widget spends the room on the number. That case is
	// pinned by "returns null rather than an illegible grid" below.)
	['360 tile', 126, 63, false],
	['390 tile', 141, 78, false],
	['430 tile', 161, 96, false],
	['320 wide, beside the value', 150, 84, false],
	['320 column', 98, 288, false],
	['320 tower', 238, 282, false],
	['744 tile', 274, 174, false],
	['744 wide, beside the value', 458, 240, false],
	['744 block', 582, 474, true],
	['744 tower', 582, 790, true],
	['tablet panel, beside the value', 396, 307, true],
	['desktop column', 123, 383, false],
	['desktop panel, beside the value', 300, 254, true],
	['desktop canvas', 444, 329, true]
];

/** How much of its region an arrangement paints, as a fraction of the area. */
const cover = (fit: { w: number; h: number }, w: number, h: number) => (fit.w / w) * (fit.h / h);

describe('gridFit — fits the box', () => {
	it('never paints outside the region it was given', () => {
		for (const weeks of Object.values(WINDOWS)) {
			for (let w = 80; w <= 620; w += 7) {
				for (let h = 40; h <= 900; h += 11) {
					for (const labels of [false, true]) {
						const fit = gridFit(w, h, weeks, labels);
						if (!fit) continue;
						expect(fit.w, `${w}×${h} weeks=${weeks} labels=${labels}`).toBeLessThanOrEqual(w);
						expect(fit.h, `${w}×${h} weeks=${weeks} labels=${labels}`).toBeLessThanOrEqual(h);
					}
				}
			}
		}
	});

	it('keeps every cell legible, and every cell the same shape', () => {
		for (const weeks of Object.values(WINDOWS)) {
			for (let w = 80; w <= 620; w += 7) {
				for (let h = 40; h <= 900; h += 11) {
					const fit = gridFit(w, h, weeks, weeks > 20);
					if (!fit) continue;
					const where = `${w}×${h} weeks=${weeks}`;
					// The seven weekdays are indivisible and capped; the week axis is free
					// inside the aspect window, which is what lets the grid fill.
					expect(fit.weekday, where).toBeGreaterThanOrEqual(GRID_MIN_CELL_PX);
					expect(fit.weekday, where).toBeLessThanOrEqual(GRID_MAX_CELL_PX);
					expect(fit.week, where).toBeGreaterThanOrEqual(GRID_MIN_CELL_PX);
					const aspect = Math.max(fit.week / fit.weekday, fit.weekday / fit.week);
					expect(aspect, where).toBeLessThanOrEqual(GRID_MAX_CELL_ASPECT + 0.05);
					// A trim keeps the RECENT end and never shows more than there is.
					expect(fit.weeks, where).toBeLessThanOrEqual(weeks);
					expect(fit.weeks, where).toBeGreaterThanOrEqual(Math.min(weeks, GRID_MIN_WEEKS));
					expect(fit.bands, where).toBeGreaterThanOrEqual(1);
					expect(fit.perBand * fit.bands, where).toBeGreaterThanOrEqual(fit.weeks);
				}
			}
		}
	});
});

describe('gridFit — fills the box', () => {
	// The floor the sweep as a whole holds to. It is not 0.9 because a 578 × 142
	// strip asked for a whole year is genuinely 53 columns wide before it is
	// anything else; the REAL boxes below are held to a much higher bar.
	const SWEEP_FLOOR = 0.6;

	it('covers most of any region it accepts', () => {
		let worst = { cover: 2, at: '' };
		for (const weeks of Object.values(WINDOWS)) {
			for (let w = 80; w <= 620; w += 7) {
				for (let h = 40; h <= 900; h += 11) {
					for (const labels of [false, true]) {
						const fit = gridFit(w, h, weeks, labels);
						if (!fit) continue;
						const c = cover(fit, w, h);
						if (c < worst.cover) worst = { cover: c, at: `${w}×${h} weeks=${weeks}` };
					}
				}
			}
		}
		expect(worst.cover, `worst at ${worst.at}`).toBeGreaterThan(SWEEP_FLOOR);
	});

	it.each(REGIONS)('fills the %s region', (name, w, h, labels) => {
		const fit = gridFit(w, h, WINDOWS.quarter, labels);
		expect(fit, name).not.toBeNull();
		// PER AXIS, not just by area: the failure mode was one axis at 100% and the
		// other at 55%, and the product of those still reads as half-survivable.
		expect(fit!.w / w, name).toBeGreaterThan(0.9);
		expect(fit!.h / h, name).toBeGreaterThan(0.9);
		expect(cover(fit!, w, h), name).toBeGreaterThan(0.88);
	});
});

describe('gridFit — spends the room on history when there is history to spend it on', () => {
	it('folds a year into bands rather than smearing it across one', () => {
		// The reported defect: `span: 'year'` in a 334 × 334 tile drew a 7px strip
		// about 60px tall floating in the middle of the box — 8% ink, and 0 audit
		// violations, because the probe cannot see the void around it.
		const fit = gridFit(308, 200, WINDOWS.year, false);
		expect(fit).not.toBeNull();
		expect(fit!.bands).toBeGreaterThan(1);
		expect(fit!.weeks).toBe(WINDOWS.year);
		expect(cover(fit!, 308, 200)).toBeGreaterThan(0.9);
	});

	it('leaves a quarter in one run — folding has to earn its seam', () => {
		// A 124px rail fits the whole quarter as one strip of weeks running down it.
		// Three stubby bands would cover a couple more percent of the box; that is
		// not worth asking the eye to find two seams (GRID_BAND_COVER_MARGIN).
		const fit = gridFit(98, 288, WINDOWS.quarter, false);
		expect(fit?.bands).toBe(1);
		expect(fit?.vertical).toBe(true);
		expect(fit?.weeks).toBe(WINDOWS.quarter);
	});

	it('trims to the most recent weeks rather than shrinking below legibility', () => {
		// A 390 tile cannot hold a year at 7px; it shows what it can, newest end kept.
		const fit = gridFit(141, 78, WINDOWS.year, false);
		expect(fit).not.toBeNull();
		expect(fit!.weeks).toBeLessThan(WINDOWS.year);
		expect(fit!.weekday).toBeGreaterThanOrEqual(GRID_MIN_CELL_PX);
		// …and what it shows ENDS at today: the grid slices the tail of the columns.
		const cols = weekColumns('2026-07-31', WINDOWS.year);
		const shown = cols.slice(cols.length - fit!.weeks);
		expect(shown.at(-1)).toEqual(cols.at(-1));
	});

	it('returns null rather than an illegible grid, so the caller can spend the room', () => {
		// The 320-phone tile after the header and the value block: 106 × 55. Seven
		// legible weekday rows need 61, so there is no grid — and saying so is what
		// lets the widget give the space to the number instead.
		expect(gridFit(106, 55, WINDOWS.quarter, false)).toBeNull();
		expect(gridFit(0, 0, WINDOWS.quarter, false)).toBeNull();
		expect(gridFit(300, 300, 0, false)).toBeNull();
	});
});

describe('gridSpanPx', () => {
	it('counts the gaps between cells and not around them', () => {
		expect(gridSpanPx(0, 10)).toBe(0);
		expect(gridSpanPx(1, 10)).toBe(10);
		expect(gridSpanPx(7, 10)).toBe(7 * 10 + 6 * GRID_GAP_PX);
	});
});
