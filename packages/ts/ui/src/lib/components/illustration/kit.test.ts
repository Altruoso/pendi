import { describe, expect, it } from 'vitest';
import { SPOT_ANGLES, SPOT_KEYS } from './kit.js';

/**
 * The rosette's geometry, pinned.
 *
 * Two surfaces draw this ring — the welcome splash and the app's loader — and
 * for one commit they each hand-wrote it. The copies were already 30 degrees
 * apart: evenly spaced either way, so each looked correct alone, while every
 * kind's colour sat somewhere different between them. Nothing could have
 * caught that except looking at both at once.
 */
describe('SPOT_ANGLES', () => {
	it('places every kind, and only the kinds', () => {
		expect(Object.keys(SPOT_ANGLES).sort()).toEqual([...SPOT_KEYS].sort());
	});

	it('is a true rosette: six distinct dots, evenly spaced', () => {
		const sorted = SPOT_KEYS.map((k) => SPOT_ANGLES[k]).sort((a, b) => a - b);
		expect(new Set(sorted).size).toBe(6);
		for (const a of sorted) expect(a).toBeGreaterThanOrEqual(0);
		for (const a of sorted) expect(a).toBeLessThan(360);
		// Equal 60 degree gaps all the way round, including the wrap.
		const gaps = sorted.map((a, i) => (i === 0 ? a + 360 - sorted[5]! : a - sorted[i - 1]!));
		expect(gaps).toEqual([60, 60, 60, 60, 60, 60]);
	});

	it('keeps the splash-derived offset, so the ring is not axis-aligned', () => {
		// 30, not 0. The reference sits half a step round; drawing it at 0 is the
		// drift this file exists to prevent, and it is invisible in isolation.
		expect(Math.min(...SPOT_KEYS.map((k) => SPOT_ANGLES[k]))).toBe(30);
		expect(SPOT_ANGLES.work).toBe(210);
	});
});
