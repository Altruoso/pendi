// app.css's colour promises, measured rather than asserted.
//
// Three separate legibility claims live in the stylesheet, and every one of them
// was measurably false somewhere before this file existed. They are not one
// claim because they do not share a floor or a background:
//
//   1. `--primary-mark` on any mark surface — a dot, a bar, an icon, a numeral.
//      **3:1**, WCAG 2.2's non-text contrast bar for a graphical object (it is
//      also the large-text bar). 14 of the 49 theme × accent pairings failed
//      this on the raw accent, the shipped Dawn × Clementine default included.
//   2. `--primary` under `--primary-foreground` — the accent as a FILL with text
//      on it. **4.5:1**, because the dominant consumer is `button.svelte`, whose
//      base is `bg-primary text-primary-foreground` at `text-sm` — 14px, which
//      is ordinary body text and gets no large-text discount. 7 of the 14
//      accent × family pairings failed this.
//   3. `--kind-*-mark` on any mark surface — a kind of time drawn as a solid
//      bar. **3:1** again, same reasoning as (1). 7 of the 42 theme × kind
//      pairings failed, all of them on Light and Dawn. (Not "the two lightest
//      themes" — Contrast's paper is lighter than Dawn's, at 0.913 relative
//      luminance against 0.895, and it has no kind failure at all.) The two
//      cross-budget lenses and the three energy levels take the same rule and
//      the same floor; see `MARK_HUES`.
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
	relativeLuminance,
	resolveRgba,
	rgbaToOklab,
	stylesheetCascade,
	type Rgba,
	type TokenLookup
} from '@pendi/engine';
import { describe, expect, it } from 'vitest';
import { COMPARISON_PALETTE } from './internal/comparison-palette.js';

const APP_CSS = resolve(dirname(fileURLToPath(import.meta.url)), './app.css');
const cascade = stylesheetCascade(readFileSync(APP_CSS, 'utf8'));

/** WCAG 2.2 AA for a graphical object, and for large text. */
const MARK_MIN = 3;
/** WCAG 2.2 AA for body text. `button.svelte` sets `text-sm` — 14px. */
const FILL_MIN = 4.5;

/**
 * How far apart two hues of the same SET must stay in OKLab.
 *
 * The correction moves four of Dawn's six kinds at once, all toward the same
 * end of the lightness axis, so "every hue clears 3:1" can be satisfied by a
 * palette in which two of them have become the same colour — the contrast
 * numbers all pass and the language stops working. Three sets are read against
 * each other and each is swept below; measured worst pairs are 0.076 (six
 * kinds), 0.066 (eight plotted) and 0.084 (three energy levels), so this floor
 * has real headroom and still bites on a correction that flattened a pair
 * together. Matches `card-legibility.test.ts`'s own guard.
 */
const HUE_MIN_DISTANCE = 0.03;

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
 * The mark rule: the smallest lightness move whose WORST case — every surface,
 * with the one-byte conversion allowance of {@link worstRatio} — clears the
 * floor.
 *
 * Two loops, and both are load-bearing. The inner one applies the correction
 * against each surface to fixpoint, because correcting away from one surface
 * can leave another binding. The outer one raises the target the search is
 * given until the ALLOWANCE is satisfied, since `ensureContrast` knows only how
 * to hit a ratio exactly and cannot be asked for headroom directly.
 */
function markFor(raw: Rgba, lookup: TokenLookup): Rgba {
	const surfaces = MARK_SURFACES.map((s) => resolveRgba(`var(--${s})`, lookup));
	const clears = (c: Rgba) => surfaces.every((s) => worstRatio(c, s) >= MARK_MIN);
	if (clears(raw)) return raw;
	for (let target = MARK_MIN; target < MARK_MIN + 1; target += 0.002) {
		let current = raw;
		for (let pass = 0; pass < 8; pass++) {
			const before = formatRgba(quantise(current));
			for (const surface of surfaces) current = ensureContrast(current, surface, target);
			if (formatRgba(quantise(current)) === before) break;
		}
		if (clears(current)) return current;
	}
	throw new Error('no lightness clears the mark floor with a conversion allowance');
}

/**
 * The weakest contrast a token expression has against any mark surface, with
 * the one-byte conversion allowance applied. See {@link worstRatio}.
 */
function worstOnSurfaces(value: string, lookup: TokenLookup): number {
	return Math.min(
		...MARK_SURFACES.map((surface) => worstRatioOf(value, `var(--${surface})`, lookup))
	);
}

const ACCENTS = AppearanceAccent.options;
/**
 * The six kinds of time. Held apart from each other by the distinctness guard
 * below, because they are one language and are read against each other.
 */
const KINDS = [
	'kind-work',
	'kind-rest',
	'kind-movement',
	'kind-break',
	'kind-connection',
	'kind-personal'
] as const;

/**
 * The three energy levels. Held apart from each other for the same reason the
 * kinds are: they are one SCALE, read against itself.
 *
 * `ENERGY_BORDER` (`internal/activity-style.ts`) draws them as a 4px left edge,
 * and in all three of its consumers — `day-timeline`, `layered-timeline` and
 * `day-plan-calendar` — that edge is the block's ONLY energy treatment: no
 * label, no icon, nothing in the accessible name. So two levels that converged
 * would leave those surfaces claiming a distinction they no longer draw, with
 * no second cue to fall back on.
 */
const ENERGY_LEVELS = ['energy-low', 'energy-medium', 'energy-high'] as const;

/**
 * Every hue that takes the mark correction: the six kinds, the two cross-budget
 * LENSES, and the three ENERGY levels.
 *
 * None of the five extra members is a kind of time — DESIGN.md calls the lenses
 * character, and energy is a property OF a block rather than a category of one.
 * They are here because the rule is about the JOB, not the taxonomy: every one
 * is drawn as a graphical object on a surface, carrying meaning alone.
 * `comparison-chart` plots the six kinds and two lenses as series lines, and
 * `ENERGY_BORDER` draws the energy scale as a 4px left edge on every block in
 * `day-timeline`, `layered-timeline` and `day-plan-calendar`.
 *
 * And they fail the same way, harder. Measured bare against Dawn's
 * `--background`, the faintest members of the whole colour language are
 * `--energy-medium` at **2.00:1**, `--energy-high` 2.32 and `--energy-low`
 * 2.37, ahead of `--mind` 2.49 and `--kind-break` 2.49 — which sit in a dead
 * heat, 0.0002 apart. Leaving energy out would have meant one rule reaching 8
 * of the 11 hues and skipping the 3 worst.
 */
const MARK_HUES = [...KINDS, 'leisure', 'mind', ...ENERGY_LEVELS] as const;

/**
 * The hues `comparison-chart` plots together as series lines — READ OFF the
 * palette it actually draws, never listed again here.
 *
 * Held apart as a set because they are read against each other on one plot —
 * the same obligation the six kinds carry, over a different membership. The
 * correction measurably erodes this: the minimum pairwise separation over the
 * eight falls from 0.0770 to 0.0672 on Dawn (leisure against kind-rest). Still
 * far above the floor, but unguarded it is exactly the drift that would let a
 * future regeneration flatten a lens onto a kind.
 *
 * Deriving the membership rather than restating it is the other half of that
 * guard. A hand-written copy would keep passing after somebody swapped a
 * palette slot — the sweep would hold the OLD eight apart while the chart drew
 * a ninth hue nothing had measured. The regex throws rather than mangles, so a
 * palette entry that stops being a `--*-mark` token is a failure here instead
 * of a silently truncated name.
 */
const PLOTTED_TOGETHER = COMPARISON_PALETTE.map((value) => {
	const named = /^var\(--(.+)-mark\)$/.exec(value);
	if (!named) throw new Error(`COMPARISON_PALETTE entry is not a --*-mark token: ${value}`);
	return named[1];
});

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

/** One 8-bit step, the unit of disagreement between two colour converters. */
const BYTE = 1 / 255;

/**
 * Contrast after moving BOTH colours one byte toward each other.
 *
 * This is the number the floors are actually held to, and the reason is that
 * nothing pins the browser's arithmetic to ours. Every token here is authored
 * in `oklch()` and so is every surface; Chrome converts them with CSS Color 4
 * gamut mapping, while `oklchToRgba` reduces chroma by binary search. The two
 * agree closely but are not the same algorithm, and a value sized to land
 * exactly on 3.0 would ship UNDER the floor the moment one channel rounded the
 * other way — with this suite still green forever, because it measures our
 * conversion and not the painted pixel.
 *
 * Measured over the 49 x 3 mark pairs, moving ONE colour costs a mean 0.060 of
 * a ratio (range 0.036-0.098) and moving BOTH — which is what this does, since
 * both are converted — costs a mean 0.106 (range 0.062-0.164). Either way it
 * dwarfs the margin a bare `>= 3` leaves: the tightest pairing sat at 3.0016.
 * Contrast is monotone in luminance, so the worst case is simply each colour
 * stepped toward the other — no need to enumerate the 729 combinations.
 */
function worstRatio(a: Rgba, b: Rgba): number {
	const qa = quantise(a);
	const qb = quantise(b);
	const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
	const step = (c: Rgba, d: number): Rgba =>
		quantise({
			r: clamp01(c.r + d * BYTE),
			g: clamp01(c.g + d * BYTE),
			b: clamp01(c.b + d * BYTE),
			a: c.a
		});
	const aIsDarker = relativeLuminance(qa) < relativeLuminance(qb);
	return contrastRatio(step(qa, aIsDarker ? 1 : -1), step(qb, aIsDarker ? -1 : 1));
}

/** {@link worstRatio} between two token expressions. */
function worstRatioOf(a: string, b: string, lookup: TokenLookup): number {
	return worstRatio(resolveRgba(a, lookup), resolveRgba(b, lookup));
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
	 * a system-chosen approximation of it — 35 of the 49 pairings take this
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
		expect(
			worstRatioOf('var(--primary)', 'var(--primary-foreground)', lookup)
		).toBeGreaterThanOrEqual(FILL_MIN);
	});
});

describe('the kind family as a bar on its own surface', () => {
	const KIND_PAIRS = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
		MARK_HUES.map((kind) => ({ theme, kind }))
	);

	it('covers every theme × hue pairing — kinds, lenses and energy', () => {
		expect(KIND_PAIRS).toHaveLength(7 * 11);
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

	/**
	 * Every pair in one set, measured against the floor.
	 *
	 * The SEPARATION is what is asserted, never the colours themselves. Pinning
	 * the shipped literals would pass by construction and say nothing about
	 * whether a reader can still tell two of them apart; this is the number that
	 * moves when a regeneration flattens a pair together.
	 *
	 * One helper for all three sets, because the obligation is one rule over
	 * three memberships — three copies of the loop is how a fourth set arrives
	 * with a floor of its own.
	 */
	function expectTellableApart(theme: ConcreteAppearanceTheme, hues: readonly string[]): void {
		const lookup = lookupFor(theme, 'clementine');
		const marks: { hue: string; rgba: Rgba }[] = hues.map((hue) => ({
			hue,
			rgba: quantise(resolveRgba(`var(--${hue}-mark)`, lookup))
		}));
		for (let i = 0; i < marks.length; i++) {
			for (let j = i + 1; j < marks.length; j++) {
				expect(
					oklabDistance(marks[i].rgba, marks[j].rgba),
					`${theme}: ${marks[i].hue} vs ${marks[j].hue}`
				).toBeGreaterThan(HUE_MIN_DISTANCE);
			}
		}
	}

	/**
	 * The plotted set is whatever `COMPARISON_PALETTE` names, and every member of
	 * it takes the correction this file measures.
	 *
	 * Both halves matter. Without the count and the distinctness check, a palette
	 * that had lost or repeated a slot would still sweep green over the survivors;
	 * without the `MARK_HUES` check, a palette naming a hue with no `-mark`
	 * sibling would resolve to nothing and be measured against nothing.
	 */
	it('plots exactly eight distinct hues, all of them corrected here', () => {
		expect(PLOTTED_TOGETHER).toHaveLength(8);
		expect(new Set(PLOTTED_TOGETHER).size).toBe(8);
		for (const hue of PLOTTED_TOGETHER) expect(MARK_HUES).toContain(hue);
	});

	it.each(CONCRETE_APPEARANCE_THEMES)(
		'keeps the eight plotted hues tellable apart on %s',
		(theme: ConcreteAppearanceTheme) => expectTellableApart(theme, PLOTTED_TOGETHER)
	);

	it.each(CONCRETE_APPEARANCE_THEMES)(
		'keeps the six kinds tellable apart on %s',
		(theme: ConcreteAppearanceTheme) => expectTellableApart(theme, KINDS)
	);

	/**
	 * The third set, and the one that had no guard at all until now.
	 *
	 * Neither sweep above covers it: `PLOTTED_TOGETHER` is the chart's eight and
	 * `KINDS` is the six, and energy is in neither. It needs its own because the
	 * three levels are a SCALE — the only thing separating "low" from "high" on a
	 * 4px edge is the colour, so a pair that converged would not merely look
	 * duller, it would stop answering the question the edge is drawn to answer.
	 *
	 * Nothing is close to breaking today: the tightest shipped pair over all seven
	 * themes is Contrast's medium↔high at 0.084, 2.8× the floor, and the
	 * correction costs Dawn's worst pair 0.012 (0.114 → 0.101). The guard is for
	 * the regeneration that has not happened yet — every ratio in this file would
	 * stay green through a collapse, because two levels at one colour each clear
	 * 3:1 perfectly well.
	 *
	 * Note where the separation actually LIVES, since it is not where the erosion
	 * came from: the three sit at 230°, 95° and 55°, so hue and chroma carry it
	 * almost entirely. Giving Dawn's medium the same lightness as its low leaves
	 * the pair at 0.1014 — unchanged to four places. So this floor bites on a hue
	 * or chroma convergence and NOT on a lightness flatten, which destroys a
	 * different property entirely — the scale's ORDER, guarded separately below.
	 */
	it.each(CONCRETE_APPEARANCE_THEMES)(
		'keeps the three energy levels tellable apart on %s',
		(theme: ConcreteAppearanceTheme) => expectTellableApart(theme, ENERGY_LEVELS)
	);

	/**
	 * The energy scale reads in the right DIRECTION: low < medium ≤ high.
	 *
	 * Distinctness is not order, and energy is the one family where order is part
	 * of the meaning. DESIGN.md calls the levels "low (cool, restful), medium
	 * (neutral-warm), high (warm, bright)", so a scale whose `medium` outshines
	 * its `high` is not merely unusual — it says the opposite of what the document
	 * promises, on a 4px edge whose whole job is to be read at a glance.
	 *
	 * **Unguarded, that inversion could return with every other test green**, and
	 * it is the likeliest regression of the lot: `ensureContrast` moves LIGHTNESS
	 * ONLY, so the sole axis the correction travels is the sole axis nothing else
	 * here measures. Raise a raw `--energy-medium` above its `--energy-high` and
	 * the ratios still clear 3:1, the pairwise separations still clear 0.03 (they
	 * are carried by hue and chroma, per the note above), and the anti-drift pin
	 * recomputes the mark from the mutated raw and agrees with it.
	 *
	 * This was also the state of the shipped base `:root` block before the
	 * correction — L 0.70 / 0.75 / 0.72, `medium` above `high` — which is exactly
	 * the defect being guarded, at 0.03 of lightness.
	 *
	 * `medium ≤ high` rather than `<`, because on five of the seven themes it is a
	 * declared TIE: dusk, dark, contrast, sand and umber all state the two at one
	 * lightness and separate them by chroma and hue instead. Only Dawn and Light
	 * (which share the base block) take the correction and come out strictly
	 * increasing.
	 */
	it.each(CONCRETE_APPEARANCE_THEMES)(
		'keeps the energy scale in order on %s',
		(theme: ConcreteAppearanceTheme) => {
			const lookup = lookupFor(theme, 'clementine');
			const [low, medium, high] = ENERGY_LEVELS.map(
				(level) => rgbaToOklab(quantise(resolveRgba(`var(--${level}-mark)`, lookup))).L
			);
			// Strict, and it has room: the tightest is Dawn's 0.0029, which is the
			// correction's own doing — the other six run 0.005 to 0.060.
			expect(medium, `${theme}: medium is not lighter than low`).toBeGreaterThan(low);
			// A tie may not read as an inversion. Both sides are measured on the
			// QUANTISED colour, the way every other promise in this file is, and 8
			// bits per channel is not fine enough to represent a tie exactly:
			// Contrast declares both at L 0.52 and ships them 0.0012 apart, in the
			// wrong direction. The worst quantisation-induced L shift over all 7 × 11
			// marks is 0.0015, so the allowance is 0.002 — a fifth of the 0.011
			// margin the two strictly-increasing themes actually have, and a
			// fifteenth of the 0.03 inversion this exists to catch.
			expect(high, `${theme}: high is darker than medium`).toBeGreaterThan(medium - 0.002);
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
	it.each(
		CONCRETE_APPEARANCE_THEMES.flatMap((theme) => MARK_HUES.map((kind) => ({ theme, kind })))
	)('--$kind-mark is the rule’s answer on $theme', ({ theme, kind }) => {
		const lookup = lookupFor(theme, 'clementine');
		expectMatchesRule(
			resolveRgba(`var(--${kind}-mark)`, lookup),
			markFor(resolveRgba(`var(--${kind})`, lookup), lookup),
			`${theme}/${kind}`
		);
	});
});
