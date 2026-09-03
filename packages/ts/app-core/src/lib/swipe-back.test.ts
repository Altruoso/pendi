/**
 * The two decisions behind swipe-to-go-back. The action's DOM wiring is not
 * covered here — `vitest.config.ts` is deliberately plugin-free, with no DOM to
 * mount into — which is why both decisions are plain functions over numbers.
 */
import { describe, expect, it } from 'vitest';
import { decideDirection, shouldCommit } from './swipe-back.js';

describe('decideDirection', () => {
	it('waits while the finger has barely moved, whichever way it went', () => {
		// The slop is about certainty, not direction: committing to "this is a
		// scroll" three pixels in is how a swipe becomes unreliable.
		expect(decideDirection(0, 0)).toBe('pending');
		expect(decideDirection(5, 2)).toBe('pending');
		expect(decideDirection(-5, 2)).toBe('pending');
		expect(decideDirection(0, -8)).toBe('pending');
	});

	it('engages on a clearly rightward drag', () => {
		expect(decideDirection(40, 5)).toBe('engage');
		expect(decideDirection(40, -5)).toBe('engage');
	});

	it('rejects a leftward drag — this gesture has one direction', () => {
		expect(decideDirection(-40, 2)).toBe('reject');
	});

	it('rejects a mostly-vertical drag, up or down', () => {
		// The message list scrolls under this gesture; a scroll that drifts sideways
		// must stay a scroll.
		expect(decideDirection(10, 60)).toBe('reject');
		expect(decideDirection(10, -60)).toBe('reject');
	});

	it('gives an exact diagonal to the scroller', () => {
		// A tie is genuinely ambiguous, and the page moving when the user meant to
		// scroll is the worse of the two failures.
		expect(decideDirection(30, 30)).toBe('reject');
		expect(decideDirection(30, -30)).toBe('reject');
		expect(decideDirection(31, 30)).toBe('engage');
	});
});

describe('shouldCommit', () => {
	const SLOW = 1000; // long enough that no distance here reads as a flick

	it('commits a slow drag past a quarter of the pane', () => {
		expect(shouldCommit(100, 400, SLOW)).toBe(true);
		expect(shouldCommit(99, 400, SLOW)).toBe(false);
	});

	it('caps the distance so a wide pane stays reachable', () => {
		// A quarter of a 1200px pane is 300px — further than a thumb travels. The
		// cap is what keeps the gesture possible at tablet width.
		expect(shouldCommit(160, 1200, SLOW)).toBe(true);
		expect(shouldCommit(300 - 1, 1200, SLOW)).toBe(true);
	});

	it('commits a flick that never reached the distance', () => {
		// 60px in 60ms is 1px/ms — decisive, and a fifth of the way across a phone.
		expect(shouldCommit(60, 400, 60)).toBe(true);
		// The same distance taken slowly is a drag the user chose to abandon.
		expect(shouldCommit(60, 400, SLOW)).toBe(false);
	});

	it('does not read jitter as a flick', () => {
		// Fast, but it went nowhere: a tap with a shaky finger.
		expect(shouldCommit(10, 400, 5)).toBe(false);
	});

	it('never commits leftward or motionless travel', () => {
		expect(shouldCommit(-200, 400, SLOW)).toBe(false);
		expect(shouldCommit(0, 400, SLOW)).toBe(false);
	});

	it('survives a zero-length gesture without dividing by it', () => {
		expect(shouldCommit(30, 400, 0)).toBe(false);
		expect(Number.isNaN(Number(shouldCommit(30, 400, 0)))).toBe(false);
	});
});
