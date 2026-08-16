// app.css's colour promises, measured rather than asserted.
//
// Three separate legibility claims live in the stylesheet, and every one of them
// was measurably false somewhere before this file existed. They are not one
// claim because they do not share a floor or a background:
//
//   1. `--primary-mark` on any mark surface — a dot, a bar, an icon, a numeral.
//      **3:1**, WCAG 2.2's non-text contrast bar for a graphical object (it is
//      also the large-text bar). 12 of the 49 theme × accent pairings failed
//      this on the raw accent, the shipped Dawn × Clementine default included.
//   2. `--primary` under `--primary-foreground` — the accent as a FILL with text
//      on it. **4.5:1**, because the dominant consumer is `button.svelte`, whose
//      base is `bg-primary text-primary-foreground` at `text-sm` — 14px, which
//      is ordinary body text and gets no large-text discount. 7 of the 14
//      accent × family pairings failed this.
//   3. `--kind-*-mark` on any mark surface — a kind of time drawn as a solid
//      bar. **3:1** again, same reasoning as (1). 6 of the 42 theme × kind
//      pairings failed, all on the two lightest themes.
//
// "Any mark surface" is `MARK_SURFACES` below, and it is not just the page —
// see that constant for why a ground-only guarantee is not one.
//
// **What is measured here is the shipped token, not the rule that produced it.**
// These tests resolve what app.css actually says through the real cascade and
// measure the contrast RATIO against the floor. They deliberately do not
// recompute the correction and compare a colour to itself — that passes by
// construction and proves nothing. The one test that DOES compare against
// `ensureContrast` is the anti-drift check at the bottom, which exists for the
// opposite reason: to catch a literal edited by hand away from the rule.
//
// The pairings are enumerated rather than sampled, so a NEW accent or a new kind
// inherits the guarantee instead of needing someone to remember to re-check it.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	AppearanceAccent,
	CONCRETE_APPEARANCE_THEMES,
	isDarkAppearanceTheme,
	type AppearanceAccent as AccentName,
	type ConcreteAppearanceTheme
} from '@pendi/types';
import {
	contrastRatio,
	ensureContrast,
	formatRgba,
	oklabDistance,
	quantise,
	resolveRgba,
	stylesheetCascade,
	type Rgba,
	type TokenLookup
} from '@pendi/engine';
import { describe, expect, it } from 'vitest';

const APP_CSS = resolve(dirname(fileURLToPath(import.meta.url)), './app.css');
const cascade = stylesheetCascade(readFileSync(APP_CSS, 'utf8'));

/** WCAG 2.2 AA for a graphical object, and for large text. */
const MARK_MIN = 3;
/** WCAG 2.2 AA for body text. `button.svelte` sets `text-sm` — 14px. */
const FILL_MIN = 4.5;

/**
 * How far apart two corrected kind hues must stay in OKLab.
 *
 * The correction moves four of Dawn's six kinds at once, all toward the same
 * end of the lightness axis, so "every kind clears 3:1" can be satisfied by a
 * palette in which two kinds have become the same colour — the contrast numbers
 * all pass and the language stops working. Measured worst pair is ~0.075, so
 * this floor has real headroom and still bites on a correction that flattened
 * two kinds together. Matches `card-legibility.test.ts`'s own guard.
 */
const KIND_MIN_DISTANCE = 0.03;

/**
 * The surfaces a mark has to stay legible on.
 *
 * Not just `--background`. Most marks in the app are not drawn on the page —
 * the calendar's today ring is on `--card`, popovers carry their own ground —
 * and every theme's card is LIGHTER than its background, which on a dark theme
 * is exactly the direction that costs a lightened mark its contrast. Dusk ×
 * Slate measures 2.75 on the ground and 2.46 on a card, so a token corrected
 * against the ground alone would ship a guarantee that fails where it is
 * actually used.
 */
const MARK_SURFACES = ['background', 'card', 'popover'] as const;

/**
 * The mark rule: move in lightness until EVERY surface clears the floor.
 *
 * Applied to fixpoint rather than once per surface, because correcting away
 * from one surface can leave another binding. All of a theme's surfaces sit on
 * the same side of the mark, so this converges immediately in practice; the
 * loop is there so the rule is stated correctly rather than incidentally.
 */
function markFor(raw: Rgba, lookup: TokenLookup): Rgba {
	let current = raw;
	for (let pass = 0; pass < 8; pass++) {
		const before = formatRgba(quantise(current));
		for (const surface of MARK_SURFACES) {
			current = ensureContrast(current, resolveRgba(`var(--${surface})`, lookup), MARK_MIN);
		}
		if (formatRgba(quantise(current)) === before) break;
	}
	return current;
}

/** The weakest contrast a token expression has against any mark surface. */
function worstOnSurfaces(value: string, lookup: TokenLookup): number {
	return Math.min(...MARK_SURFACES.map((surface) => ratio(value, `var(--${surface})`, lookup)));
}

const ACCENTS = AppearanceAccent.options;
const KINDS = [
	'kind-work',
	'kind-rest',
	'kind-movement',
	'kind-break',
	'kind-connection',
	'kind-personal'
] as const;

/** The tokens `<html>` computes for one appearance, through the real cascade. */
function lookupFor(theme: ConcreteAppearanceTheme, accent: AccentName): TokenLookup {
	const tokens = cascade({
		theme,
		accent,
		style: 'default',
		appFont: 'default',
		dark: isDarkAppearanceTheme(theme)
	});
	return (name) => tokens[name];
}

/**
 * Contrast between two token expressions, on the 8 bits a screen paints.
 *
 * Quantised on both sides deliberately: `ensureContrast` searches on 8-bit
 * values because that is what ships, and measuring the float intermediates
 * instead reports a near-miss (2.9987:1) for a colour that is correct in every
 * pixel anyone can see.
 */
function ratio(a: string, b: string, lookup: TokenLookup): number {
	return contrastRatio(quantise(resolveRgba(a, lookup)), quantise(resolveRgba(b, lookup)));
}

const PAIRS = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
	ACCENTS.map((accent) => ({ theme, accent }))
);

describe('the accent as a mark on its own surface', () => {
	it('covers every theme × accent pairing', () => {
		expect(PAIRS).toHaveLength(7 * 7);
	});

	it.each(PAIRS)(
		'--primary-mark clears 3:1 on every surface of $theme / $accent',
		({ theme, accent }) => {
			const lookup = lookupFor(theme, accent);
			expect(worstOnSurfaces('var(--primary-mark)', lookup)).toBeGreaterThanOrEqual(MARK_MIN);
		}
	);

	/**
	 * The correction is the SMALLEST one that works, which here means: where the
	 * accent already clears the floor it is handed back untouched.
	 *
	 * This is the property that keeps a mark the person's own accent rather than
	 * a system-chosen approximation of it — 37 of the 49 pairings take this
	 * branch. Without it, "every mark passes" could be satisfied by darkening
	 * every accent on every theme, which would pass the sweep above and quietly
	 * repaint the whole product.
	 */
	it.each(PAIRS)('leaves $accent alone on $theme when it already clears', ({ theme, accent }) => {
		const lookup = lookupFor(theme, accent);
		if (worstOnSurfaces('var(--primary)', lookup) < MARK_MIN) return;
		expect(formatRgba(quantise(resolveRgba('var(--primary-mark)', lookup)))).toBe(
			formatRgba(quantise(resolveRgba('var(--primary)', lookup)))
		);
	});
});

describe('the accent as a fill, with text on it', () => {
	const FILLS = (['light', 'dark'] as const).flatMap((family) =>
		ACCENTS.map((accent) => ({
			family,
			accent,
			// One representative theme per family: `--primary` and
			// `--primary-foreground` are accent-owned and vary only by whether
			// `<html>` carries `dark`, so a theme sweep would re-measure identical
			// pairs six more times and claim more coverage than it has.
			theme: (family === 'dark' ? 'dusk' : 'dawn') as ConcreteAppearanceTheme
		}))
	);

	it('covers every accent in both families', () => {
		expect(FILLS).toHaveLength(7 * 2);
	});

	it.each(FILLS)('--primary-foreground clears 4.5:1 on $accent / $family', ({ theme, accent }) => {
		const lookup = lookupFor(theme, accent);
		expect(ratio('var(--primary)', 'var(--primary-foreground)', lookup)).toBeGreaterThanOrEqual(
			FILL_MIN
		);
	});
});

describe('the kind family as a bar on its own surface', () => {
	const KIND_PAIRS = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
		KINDS.map((kind) => ({ theme, kind }))
	);

	it('covers every theme × kind pairing', () => {
		expect(KIND_PAIRS).toHaveLength(7 * 6);
	});

	it.each(KIND_PAIRS)('--$kind-mark clears 3:1 on $theme', ({ theme, kind }) => {
		// The kind hues are theme-scoped and do not vary with the accent, so the
		// accent is held fixed rather than multiplying the sweep by seven.
		const lookup = lookupFor(theme, 'clementine');
		expect(worstOnSurfaces(`var(--${kind}-mark)`, lookup)).toBeGreaterThanOrEqual(MARK_MIN);
	});

	it.each(KIND_PAIRS)('leaves $kind alone on $theme when it already clears', ({ theme, kind }) => {
		const lookup = lookupFor(theme, 'clementine');
		if (worstOnSurfaces(`var(--${kind})`, lookup) < MARK_MIN) return;
		expect(formatRgba(quantise(resolveRgba(`var(--${kind}-mark)`, lookup)))).toBe(
			formatRgba(quantise(resolveRgba(`var(--${kind})`, lookup)))
		);
	});

	it.each(CONCRETE_APPEARANCE_THEMES)(
		'keeps the six kinds tellable apart on %s',
		(theme: ConcreteAppearanceTheme) => {
			const lookup = lookupFor(theme, 'clementine');
			const marks: { kind: string; rgba: Rgba }[] = KINDS.map((kind) => ({
				kind,
				rgba: quantise(resolveRgba(`var(--${kind}-mark)`, lookup))
			}));
			for (let i = 0; i < marks.length; i++) {
				for (let j = i + 1; j < marks.length; j++) {
					expect(
						oklabDistance(marks[i].rgba, marks[j].rgba),
						`${theme}: ${marks[i].kind} vs ${marks[j].kind}`
					).toBeGreaterThan(KIND_MIN_DISTANCE);
				}
			}
		}
	);

	// …and the measure has to be able to report a failure, or the sweep above is
	// decoration: a colour is zero from itself.
	it('measures distinctness with something that can report zero', () => {
		const lookup = lookupFor('dawn', 'clementine');
		const rest = quantise(resolveRgba('var(--kind-rest-mark)', lookup));
		expect(oklabDistance(rest, rest)).toBe(0);
		expect(
			oklabDistance(rest, quantise(resolveRgba('var(--kind-work-mark)', lookup)))
		).toBeGreaterThan(0);
	});
});

/**
 * The literals in app.css are what `ensureContrast` produces — still.
 *
 * The sweeps above measure ratios, which is the guarantee that matters, but a
 * ratio floor is satisfied by any value at or above it: someone could hand-edit
 * a mark two shades darker "to be safe" and every test would stay green while
 * the accent quietly stopped being the person's accent. This is the check that
 * the stylesheet still says what the rule says, and it is the reason the mark
 * family can be regenerated mechanically rather than re-reviewed by eye.
 *
 * It is NOT the proof that the tokens are legible — that would be comparing a
 * value against a recomputation of itself. The ratio sweeps above are that.
 */
describe('the shipped literals still match the rule that generated them', () => {
	/**
	 * Within one 8-bit step per channel, because app.css states these in
	 * `oklch()`: the value makes a round trip through a colour space on its way
	 * to a pixel and need not land on the identical byte the search returned.
	 */
	function expectMatchesRule(shipped: Rgba, expected: Rgba, label: string): void {
		const a = quantise(shipped);
		const b = quantise(expected);
		expect(Math.abs(a.r - b.r) * 255, `${label} red`).toBeLessThanOrEqual(1);
		expect(Math.abs(a.g - b.g) * 255, `${label} green`).toBeLessThanOrEqual(1);
		expect(Math.abs(a.b - b.b) * 255, `${label} blue`).toBeLessThanOrEqual(1);
	}

	it.each(PAIRS)('--primary-mark is the rule’s answer on $theme / $accent', ({ theme, accent }) => {
		const lookup = lookupFor(theme, accent);
		expectMatchesRule(
			resolveRgba('var(--primary-mark)', lookup),
			markFor(resolveRgba('var(--primary)', lookup), lookup),
			`${theme}/${accent}`
		);
	});

	// The kind family takes the SAME rule — that is the point of it being one
	// function rather than two hand-tuned tables — so it is pinned the same way.
	it.each(CONCRETE_APPEARANCE_THEMES.flatMap((theme) => KINDS.map((kind) => ({ theme, kind }))))(
		'--$kind-mark is the rule’s answer on $theme',
		({ theme, kind }) => {
			const lookup = lookupFor(theme, 'clementine');
			expectMatchesRule(
				resolveRgba(`var(--${kind}-mark)`, lookup),
				markFor(resolveRgba(`var(--${kind})`, lookup), lookup),
				`${theme}/${kind}`
			);
		}
	);
});
