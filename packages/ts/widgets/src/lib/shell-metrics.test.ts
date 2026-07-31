/**
 * WHO IS THE BUTTON, pinned.
 *
 * The shell's opener used to be keyed on `!!action` — whether a snippet was
 * PASSED. A Svelte snippet prop is truthy whatever its body emits, so a widget
 * that correctly dropped its 36 px control on a 124 px box still lost
 * `role="button"` on the tile: at four of nine sizes on every phone width, a
 * 334 × 159 tap target became a 306 × 17 header line with 320 × 140 px of dead
 * surface under it. This is a pure decision table precisely so it can be tested
 * without a DOM: the component derives from these two functions and renders the
 * action under the same predicate, so markup and role cannot disagree.
 *
 * What it does NOT cover, because it is not a decision: the tile stays the
 * POINTER target in both `frame` and `header`. That lives in the component's
 * guarded `onclick`.
 */
import { describe, expect, it } from 'vitest';
import { TIER_ORDER, type ContentTier } from './sizes.js';
import { shellActionShows, shellOpener, type ShellOpenerInput } from './shell-metrics.js';

/** The component's own default (`actionFrom = 'nano'`): wherever the header
 *  renders, so does the action. */
const DEFAULT_ACTION_FROM: ContentTier = 'nano';

/** Tiers at which the shell renders a header at all — `nano` never does. */
const HEADED = TIER_ORDER.filter((t) => t !== 'nano');

const input = (over: Partial<ShellOpenerInput> = {}): ShellOpenerInput => ({
	action: false,
	header: true,
	tier: 'card',
	actionFrom: DEFAULT_ACTION_FROM,
	openable: true,
	...over
});

describe('shellOpener', () => {
	it('gives the frame the role when nothing interactive is nested in it', () => {
		for (const tier of TIER_ORDER) {
			expect(shellOpener(input({ tier, action: false }))).toBe('frame');
		}
	});

	it('moves the role to the header only where the action really renders', () => {
		// The reference shell: a 36 px Add that cannot fit a 124 px strip, so it
		// is declared from `card` up.
		for (const tier of TIER_ORDER) {
			const i = input({ tier, action: true, actionFrom: 'card' });
			const expected = tier === 'card' || tier === 'rich' ? 'header' : 'frame';
			expect(shellOpener(i), tier).toBe(expected);
			expect(shellActionShows(i), tier).toBe(expected === 'header');
		}
	});

	it('keeps the whole tile the button where there is no header to hold the action', () => {
		// micro/nano suppress the header, so the action has nowhere to render —
		// the tile is the button however low `actionFrom` goes.
		for (const tier of ['nano', 'micro'] as const) {
			expect(shellOpener(input({ tier, header: false, action: true, actionFrom: 'nano' }))).toBe(
				'frame'
			);
		}
	});

	it('renders the action at every headed tier under the default gate', () => {
		for (const tier of HEADED) {
			const i = input({ tier, action: true, actionFrom: DEFAULT_ACTION_FROM });
			expect(shellActionShows(i), tier).toBe(true);
			expect(shellOpener(i), tier).toBe('header');
		}
	});

	it('never leaves an openable tile without an opener', () => {
		// The invariant the regression broke in spirit: something always opens it.
		for (const tier of TIER_ORDER) {
			for (const action of [false, true]) {
				for (const actionFrom of TIER_ORDER) {
					for (const header of [false, true]) {
						const i = input({ tier, action, actionFrom, header });
						expect(shellOpener(i), `${tier}/${actionFrom}`).not.toBe('none');
						// And the header never carries the role without a control beside it.
						expect(shellOpener(i) === 'header', `${tier}/${actionFrom}`).toBe(shellActionShows(i));
					}
				}
			}
		}
	});

	it('opens nothing while the board is being arranged', () => {
		for (const tier of TIER_ORDER) {
			expect(shellOpener(input({ tier, openable: false, action: true }))).toBe('none');
			expect(shellOpener(input({ tier, openable: undefined, action: true }))).toBe('none');
		}
	});
});
