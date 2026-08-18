// DESIGN.md's measured figures, re-derived from app.css on every run.
//
// DESIGN.md is a document of record: it states, as fact, which accents take the
// dark-family lift, which theme × accent pairings fall below 3:1 and by how
// much, how far apart the colour languages stay. Every one of those is a
// property of `app.css` — and until this file existed, nothing tied the two
// together. The figures were kept true by whoever last edited the document,
// which is another way of saying they were kept true by nobody: this workstream
// found NINE false or self-contradicting enumerations across the repo, three of
// them in DESIGN.md, including a policy the document said "covers all seven
// accents" when the stylesheet applies it to five.
//
// So the figures are no longer trusted, they are PARSED. Each set below pulls
// the numbers out of DESIGN.md's own prose and compares them against a fresh
// measurement of the shipped stylesheet, which makes both directions of drift
// loud: edit a figure in the document and this goes red, edit the token in
// app.css and it goes red too. Neither file can be quietly moved to agree with
// the other, because neither is the assertion — the assertion is that they
// agree.
//
// **The parse must never pass vacuously.** {@link section} THROWS when an anchor
// has moved rather than returning an empty string, and every extractor asserts
// how many entries it found. A guard that silently matches nothing is worse than
// no guard, because it reads as coverage. (The sibling guard in `@pendi/app-core`
// learned this the hard way: its first cut scanned the file it lived in, found
// its OWN literals, and survived the mutation of the prose it was written to
// protect.)
//
// **Every ratio here is QUANTISED** — both colours converted to sRGB and rounded
// to 8 bits per channel before measuring. That is what a screen paints, it is
// what `token-contrast.test.ts` measures everywhere, and it is not cosmetic: it
// decides figures at the second decimal. Unquantised, `--kind-personal` reads
// 2.77 rather than 2.76, and `--mind`/`--kind-break` sit 0.0079 apart instead of
// the 0.0002 that makes them the dead heat both documents spend a sentence on.
// DESIGN.md now states the convention beside the ranking.
//
// **What this file deliberately does NOT cover**, so the coverage is not
// overstated:
//
//  1. **The pre-fix FILL measurements** — "Clementine **2.93:1**, Sky 3.45, Sage
//     3.71, Lavender 4.00, Terracotta 4.39 … Honey (6.32) and Slate (5.66)".
//     Those were measured against a near-white `--primary-foreground` that
//     app.css no longer contains, so the shipped stylesheet cannot reproduce
//     them and no re-derivation from it would mean anything. They were checked
//     by hand against the stylesheet as of `d3071859^` and are correct under the
//     quantised convention; they are simply not checkABLE from here, and a guard
//     that pretended otherwise would be asserting a value against itself.
//  2. **Numbers mentioned in passing outside the anchored sections** — the
//     semantic-colour asides, the typography ratios, the spacing scale. They are
//     prose, not tables, and pinning them would make this file a tax on editing
//     the document rather than a check on its truth.
//  3. **`comparison-palette.ts`'s hue-angle spacing claims** (75° consecutive,
//     80° pairwise). They belong to the palette's own guard, not to DESIGN.md.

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

const here = dirname(fileURLToPath(import.meta.url));
const APP_CSS = resolve(here, './app.css');
/** The repo root, five levels up from `packages/ts/ui/src/lib`. */
const DESIGN_MD = resolve(here, '../../../../../DESIGN.md');

const cascade = stylesheetCascade(readFileSync(APP_CSS, 'utf8'));

/**
 * DESIGN.md with every whitespace run collapsed to one space.
 *
 * The document is hard-wrapped at 90 columns, so a single claim routinely spans
 * a newline and an indent — "Light ×\n  Honey 2.32" is one of the eleven
 * pairings this file parses. Matching against the raw text would silently miss
 * whichever entries happened to straddle a wrap, which is exactly the sort of
 * partial coverage that reads as complete.
 */
const FLAT = readFileSync(DESIGN_MD, 'utf8').replace(/\s+/g, ' ');

/**
 * One anchored region of the document, or a hard failure.
 *
 * THROWS rather than returning `''` when an anchor has moved. An extractor
 * handed an empty string finds nothing, asserts nothing, and passes — so the day
 * someone rewords a heading, a silent version of this file would report full
 * coverage of a document it could no longer find.
 */
function section(label: string, from: string, to: string): string {
	const start = FLAT.indexOf(from);
	if (start < 0) throw new Error(`DESIGN.md: the ${label} section no longer opens with "${from}"`);
	const end = FLAT.indexOf(to, start + from.length);
	if (end < 0) throw new Error(`DESIGN.md: the ${label} section no longer closes with "${to}"`);
	return FLAT.slice(start, end + to.length);
}

/** The one regex match a claim is allowed to have, or a hard failure. */
function one(label: string, text: string, re: RegExp): RegExpMatchArray {
	const m = re.exec(text);
	if (!m) throw new Error(`DESIGN.md: could not find the ${label} figure (${re})`);
	return m;
}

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

const px = (value: string, lookup: TokenLookup): Rgba => quantise(resolveRgba(value, lookup));
/** Contrast between two token expressions, on the colours a screen paints. */
const ratio = (a: string, b: string, lookup: TokenLookup): number =>
	contrastRatio(px(a, lookup), px(b, lookup));
/** OKLab separation between two token expressions, likewise quantised. */
const apart = (a: string, b: string, lookup: TokenLookup): number =>
	oklabDistance(px(a, lookup), px(b, lookup));

/**
 * A measurement rendered at the precision the DOCUMENT chose to print it.
 *
 * Comparing strings rather than numbers-within-a-tolerance is deliberate: the
 * ranking prints `--mind` and `--kind-break` to four places precisely because
 * they are 0.0002 apart, and a tolerance loose enough to accept "2.49" for both
 * would erase the tie the document exists to record.
 */
const like = (measured: number, documented: string): string =>
	measured.toFixed((documented.split('.')[1] ?? '').length);

const ACCENTS = AppearanceAccent.options;
const KINDS = [
	'kind-work',
	'kind-rest',
	'kind-movement',
	'kind-break',
	'kind-connection',
	'kind-personal'
] as const;
const ENERGY = ['energy-low', 'energy-medium', 'energy-high'] as const;

/** DESIGN.md names a theme or an accent in prose Title-Case; app.css keys them
 *  lowercase. This is the only difference between the two vocabularies. */
const lower = (s: string) => s.toLowerCase();

describe('DESIGN.md — the accent preset table', () => {
	const table = section('accent preset', '| Accent |', '| neutral / no-color |');
	const rows = [
		...table.matchAll(/\| \*{0,2}([A-Z][a-z]+)\*{0,2}(?: \(default\))? \| `(oklch\([^)]*\))` \|/g)
	];

	it('lists every accent the vocabulary offers, exactly once', () => {
		expect(rows).toHaveLength(ACCENTS.length);
		expect(rows.map((r) => lower(r[1])).sort()).toEqual([...ACCENTS].sort());
	});

	it.each(rows.map((r) => ({ accent: lower(r[1]) as AccentName, documented: r[2] })))(
		'quotes app.css’s own light-family --primary for $accent',
		({ accent, documented }) => {
			// Compared as COLOUR, not as text: the table writes `oklch(0.60 0.08 150)`
			// where app.css writes `oklch(0.6 0.08 150)`, and a trailing zero is not a
			// drift. Anything that moves the painted pixel is.
			const lookup = lookupFor('dawn', accent);
			expect(px(documented, lookup)).toEqual(px('var(--primary)', lookup));
		}
	);
});

describe('DESIGN.md — the dark-family accent lift', () => {
	const claim = section('dark-family lift', '`--ring` is the accent at', 'table are Slate.');

	/** The accents whose dark `--primary` is not their light one. */
	const lifted = ACCENTS.filter((accent) => {
		const light = px('var(--primary)', lookupFor('dawn', accent));
		const dark = px('var(--primary)', lookupFor('dusk', accent));
		return light.r !== dark.r || light.g !== dark.g || light.b !== dark.b;
	});

	/**
	 * The enumeration that started this file.
	 *
	 * DESIGN.md said the policy "now covers all seven accents" while app.css
	 * applies it to five — Honey and Slate carry none. Both halves are asserted,
	 * the COUNT and the MEMBERSHIP, because a document that names five accents and
	 * calls them six is wrong in a way a count alone would catch and a list alone
	 * would not, and vice versa.
	 */
	it('names the accents that actually carry a lift, and counts them', () => {
		const [, count, list] = one(
			'lift coverage',
			claim,
			/covers \*\*(\w+)\*\* of the seven: ([^.]+)\./
		);
		const named = list
			.split(/,| and /)
			.map((s) => lower(s.trim()))
			.filter(Boolean);
		expect(named.sort()).toEqual([...lifted].sort());
		expect(['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'][lifted.length]).toBe(
			count
		);
	});

	it('states the size of the lift the five actually take', () => {
		const [, step] = one('lift step', claim, /lift accent L by ~(\d\.\d+)/);
		for (const accent of lifted) {
			const light = rgbaToOklab(px('var(--primary)', lookupFor('dawn', accent))).L;
			const dark = rgbaToOklab(px('var(--primary)', lookupFor('dusk', accent))).L;
			expect(like(dark - light, step), `${accent} lift`).toBe(step);
		}
	});

	/** Honey is the reason one of the two omissions is not a bug, so the numbers
	 *  that make it not a bug are held to the stylesheet like any other. */
	it('is right about why Honey needs none', () => {
		const [, lightness] = one('Honey lightness', claim, /at L (\d\.\d+)/);
		const [, ground, card] = one(
			'Honey on Dusk',
			claim,
			/(\d\.\d{2}) on Dusk's ground, (\d\.\d{2}) on its card/
		);
		const lookup = lookupFor('dusk', 'honey');
		expect(like(rgbaToOklab(px('var(--primary)', lookup)).L, lightness)).toBe(lightness);
		expect(like(ratio('var(--primary)', 'var(--background)', lookup), ground)).toBe(ground);
		expect(like(ratio('var(--primary)', 'var(--card)', lookup), card)).toBe(card);
		// …and Honey is in fact the lightest accent, which is the claim's premise.
		const lightest = [...ACCENTS].sort(
			(a, b) =>
				rgbaToOklab(px('var(--primary)', lookupFor('dawn', b))).L -
				rgbaToOklab(px('var(--primary)', lookupFor('dawn', a))).L
		)[0];
		expect(lightest).toBe('honey');
	});

	/** And Slate is the other, by a different route: it is corrected in the
	 *  `--primary-mark` table instead, which the claim says is all-Slate. */
	it('is right that every dark `--primary-mark` cell is Slate', () => {
		const dark = CONCRETE_APPEARANCE_THEMES.filter(isDarkAppearanceTheme);
		const corrected = dark.flatMap((theme) =>
			ACCENTS.filter((accent) => {
				const lookup = lookupFor(theme, accent);
				const raw = px('var(--primary)', lookup);
				const mark = px('var(--primary-mark)', lookup);
				return raw.r !== mark.r || raw.g !== mark.g || raw.b !== mark.b;
			})
		);
		expect(corrected).toHaveLength(dark.length);
		expect([...new Set(corrected)]).toEqual(['slate']);
	});
});

describe('DESIGN.md — the accent as a mark below the 3:1 floor', () => {
	const claim = section(
		'accent-as-mark',
		'- **As a mark on `--background`**',
		'clear the bare floor and not the allowance).'
	);

	const pairs = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
		ACCENTS.map((accent) => ({ theme, accent, lookup: lookupFor(theme, accent) }))
	);
	const failing = pairs.filter(
		({ lookup }) => ratio('var(--primary)', 'var(--background)', lookup) < 3
	);
	const overridden = pairs.filter(({ lookup }) => {
		const raw = px('var(--primary)', lookup);
		const mark = px('var(--primary-mark)', lookup);
		return raw.r !== mark.r || raw.g !== mark.g || raw.b !== mark.b;
	});

	it('counts the grid, the failures and the overrides as app.css has them', () => {
		expect(one('grid size', claim, /of the (\d+) theme × accent pairings/)[1]).toBe(
			String(pairs.length)
		);
		expect(one('failure count', claim, /\*\*(\d+) fall below the 3:1 floor\*\*/)[1]).toBe(
			String(failing.length)
		);
		expect(one('override count', claim, /app\.css overrides \*\*(\d+)\*\*/)[1]).toBe(
			String(overridden.length)
		);
	});

	/**
	 * The parenthesised list is COMPLETE, not a sample.
	 *
	 * The document presents these as the full set below the floor, so a pairing
	 * that drops under 3:1 and is not named is a false enumeration of exactly the
	 * kind this file exists to prevent — and one that is named but no longer fails
	 * is the same defect running the other way. Both directions are asserted by
	 * comparing the two sets outright rather than checking membership one way.
	 */
	it('names every sub-floor pairing, and only those, with its measured ratio', () => {
		const documented = [
			...claim.matchAll(/([A-Z][a-z]+) × ([A-Z][a-z]+)(?: is| at)? \*{0,2}(\d\.\d{2})/g)
		].map((m) => ({ theme: lower(m[1]), accent: lower(m[2]), figure: m[3] }));

		expect(documented).toHaveLength(failing.length);
		expect(documented.map((d) => `${d.theme}/${d.accent}`).sort()).toEqual(
			failing.map((f) => `${f.theme}/${f.accent}`).sort()
		);
		for (const { theme, accent, figure } of documented) {
			const lookup = lookupFor(theme as ConcreteAppearanceTheme, accent as AccentName);
			expect(
				like(ratio('var(--primary)', 'var(--background)', lookup), figure),
				`${theme} × ${accent}`
			).toBe(figure);
		}
	});

	/** The one pairing the document uses to explain why the override count is
	 *  larger than the failure count: it passes on the ground and fails on a card. */
	it('measures Dark × Slate on both surfaces the way it says', () => {
		const [, ground, card] = one(
			'Dark × Slate',
			claim,
			/Dark × Slate clears 3:1 on the ground at (\d\.\d{2}) and not on a card at (\d\.\d{2})/
		);
		const lookup = lookupFor('dark', 'slate');
		expect(like(ratio('var(--primary)', 'var(--background)', lookup), ground)).toBe(ground);
		expect(like(ratio('var(--primary)', 'var(--card)', lookup), card)).toBe(card);
	});
});

/**
 * "The correction is small" is itself a measured claim, and it is the one that
 * justifies the whole mark family being a short list rather than a repaint.
 *
 * Found by mutation: an earlier cut of this file guarded the failure counts and
 * not the UNTOUCHED counts, so "35 of the 49" could drift to any number without a
 * test noticing — the complement of a guarded number is not a guarded number.
 */
describe('DESIGN.md — how little the correction actually touches', () => {
	const claim = section(
		'cost to identity',
		"Cost to the accent's identity stays small",
		'Only a pairing that actually falls short is overridden.'
	);

	const untouched = (cells: { lookup: TokenLookup; token: string }[]) =>
		cells.filter(({ lookup, token }) => {
			const raw = px(`var(--${token})`, lookup);
			const mark = px(`var(--${token}-mark)`, lookup);
			return raw.r === mark.r && raw.g === mark.g && raw.b === mark.b;
		}).length;

	it('counts the pairings the rule hands back unchanged', () => {
		const accentCells = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
			ACCENTS.map((accent) => ({ lookup: lookupFor(theme, accent), token: 'primary' }))
		);
		const kindCells = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
			KINDS.map((kind) => ({ lookup: lookupFor(theme, 'clementine'), token: kind }))
		);
		const [, accentKept, accentTotal, kindKept, kindTotal] = one(
			'untouched counts',
			claim,
			/\*\*(\d+) of the (\d+)\*\* accent pairings and \*\*(\d+) of the (\d+)\*\* kind pairings/
		);
		expect([Number(accentTotal), Number(accentKept)]).toEqual([
			accentCells.length,
			untouched(accentCells)
		]);
		expect([Number(kindTotal), Number(kindKept)]).toEqual([kindCells.length, untouched(kindCells)]);
	});
});

/**
 * The landing page runs its own stylesheet, so only the IN-APP half of this
 * comparison is checkable here — and that is exactly the half that keeps moving,
 * because it is the half app.css owns.
 */
describe('DESIGN.md — the app’s own Clementine, in both families', () => {
	const claim = section(
		'landing comparison',
		'The app keeps the true Clementine at',
		'the same ratio to three figures.'
	);

	it.each([
		{
			family: 'light',
			theme: 'dawn' as ConcreteAppearanceTheme,
			re: /The app keeps the true Clementine at `(oklch\([^)]*\))` and inked it dark, at (\d\.\d{2})/
		},
		{
			family: 'dark',
			theme: 'dusk' as ConcreteAppearanceTheme,
			re: /the landing declares `(oklch\([^)]*\))` over a dark ink at (\d\.\d{2}):1, which is the app's own dusk\/dark Clementine/
		}
	])('quotes the shipped $family Clementine and its fill ratio', ({ theme, re }) => {
		const [, colour, figure] = one('Clementine', claim, re);
		const lookup = lookupFor(theme, 'clementine');
		expect(px(colour, lookup)).toEqual(px('var(--primary)', lookup));
		expect(like(ratio('var(--primary)', 'var(--primary-foreground)', lookup), figure)).toBe(figure);
	});
});

describe('DESIGN.md — the kind hues that fall short as a bar', () => {
	const claim = section(
		'kind failures',
		'asked to carry meaning alone,',
		'not the one-byte conversion allowance.'
	);

	const kindPairs = CONCRETE_APPEARANCE_THEMES.flatMap((theme) =>
		KINDS.map((kind) => ({ theme, kind, lookup: lookupFor(theme, 'clementine') }))
	);
	const failing = kindPairs.filter(
		({ kind, lookup }) => ratio(`var(--${kind})`, 'var(--background)', lookup) < 3
	);
	const identical = kindPairs.filter(({ kind, lookup }) => {
		const raw = px(`var(--${kind})`, lookup);
		const mark = px(`var(--${kind}-mark)`, lookup);
		return raw.r === mark.r && raw.g === mark.g && raw.b === mark.b;
	});

	it('counts the kind grid, its failures and its untouched cells', () => {
		const [, failed, grid] = one(
			'kind counts',
			claim,
			/\*\*(\d+) of the (\d+) theme × kind pairings fell below 3:1\*\*/
		);
		expect(Number(grid)).toBe(kindPairs.length);
		expect(Number(failed)).toBe(failing.length);
		expect(one('byte-identical count', claim, /(\d+) of the 42 come back byte-identical/)[1]).toBe(
			String(identical.length)
		);
	});

	it('quotes Dawn’s four short kinds at their measured ratios', () => {
		const documented = [...claim.matchAll(/`--(kind-[a-z]+)`(?: at)? \*{0,2}(\d\.\d{2})/g)];
		const dawn = failing.filter((f) => f.theme === 'dawn');
		expect(documented).toHaveLength(dawn.length);
		expect(documented.map((m) => m[1]).sort()).toEqual(dawn.map((d) => d.kind).sort());
		const lookup = lookupFor('dawn', 'clementine');
		for (const [, kind, figure] of documented) {
			expect(like(ratio(`var(--${kind})`, 'var(--background)', lookup), figure), kind).toBe(figure);
		}
	});

	it('quotes Light’s two short kinds, and its lone allowance-only override', () => {
		const [, brk, movement] = one(
			'Light kinds',
			claim,
			/with Light's break at (\d\.\d{2}) and movement at (\d\.\d{2})/
		);
		const lookup = lookupFor('light', 'clementine');
		expect(like(ratio('var(--kind-break)', 'var(--background)', lookup), brk)).toBe(brk);
		expect(like(ratio('var(--kind-movement)', 'var(--background)', lookup), movement)).toBe(
			movement
		);

		// The seventh override: it clears the bare floor on the ground and only
		// fails once the one-byte allowance is applied, which is why the override
		// count runs one ahead of the failure count on Light.
		const [, bare] = one('Light connection', claim, /clears the bare floor at (\d\.\d{2})/);
		expect(like(ratio('var(--kind-connection)', 'var(--background)', lookup), bare)).toBe(bare);
	});

	/** The aside that stops "Light and Dawn" being read as "the two lightest
	 *  themes" — it is a claim about paper, and paper is measurable. */
	it('is right that Contrast’s paper is lighter than Dawn’s', () => {
		const [, contrast, dawn] = one(
			'paper luminance',
			claim,
			/(\d\.\d{3}) relative luminance against (\d\.\d{3})/
		);
		const paper = (theme: ConcreteAppearanceTheme) =>
			relativeLuminance(px('var(--background)', lookupFor(theme, 'clementine')));
		expect(like(paper('contrast'), contrast)).toBe(contrast);
		expect(like(paper('dawn'), dawn)).toBe(dawn);
		expect(paper('contrast')).toBeGreaterThan(paper('dawn'));
	});
});

describe('DESIGN.md — the ranking of the eleven mark hues on Dawn', () => {
	const claim = section(
		'eleven-hue ranking',
		'the full ranking of the eleven hues starts:',
		'clear it.'
	);
	const lookup = lookupFor('dawn', 'clementine');

	/**
	 * The ranking is an ORDER as well as a set of figures, and the document leans
	 * on the order — "the faintest mark in the product is an energy level" is a
	 * statement about position one. So the parsed sequence is compared to the
	 * measured sequence as a LIST, not as a set: a swap that left every figure
	 * attached to the right token would still be a lie about the ranking.
	 */
	const documented = [...claim.matchAll(/`--([a-z-]+)` \*{0,2}(\d\.\d{2,4})/g)].map((m) => ({
		hue: m[1],
		figure: m[2]
	}));
	const measured = [...KINDS, 'leisure', 'mind', ...ENERGY]
		.map((hue) => ({ hue, value: ratio(`var(--${hue})`, 'var(--background)', lookup) }))
		.sort((a, b) => a.value - b.value);

	it('ranks every mark hue, faintest first, in the measured order', () => {
		expect(documented).toHaveLength(measured.length);
		expect(documented.map((d) => d.hue)).toEqual(measured.map((m) => m.hue));
	});

	it.each(documented)(
		'quotes app.css’s measured ratio for --$hue as $figure',
		({ hue, figure }) => {
			expect(like(ratio(`var(--${hue})`, 'var(--background)', lookup), figure)).toBe(figure);
		}
	);

	/**
	 * The dead heat, asserted as a SEPARATION rather than as two figures.
	 *
	 * The two ratios above already pin `--mind` at 2.4900 and `--kind-break` at
	 * 2.4902, but neither says they are a tie — and the tie is the claim the extra
	 * two decimals exist for. Printing break as 2.50 would satisfy every other
	 * assertion in this file and turn a measured dead heat into an ordering nobody
	 * measured.
	 */
	it('is right that --mind and --kind-break are a dead heat', () => {
		const heat = section('dead heat', 'So the faintest mark in the product', 'apart.');
		const [, gap] = one('dead heat', heat, /dead heat (\d\.\d{4}) apart/);
		const mind = ratio('var(--mind)', 'var(--background)', lookup);
		const brk = ratio('var(--kind-break)', 'var(--background)', lookup);
		expect(like(Math.abs(brk - mind), gap)).toBe(gap);
	});
});

describe('DESIGN.md — the distinctness table', () => {
	const table = section('distinctness', '| set read together', 'Contrast, medium ↔ high |');

	/** The plotted set is read OFF the palette, never listed again — the same
	 *  derivation `token-contrast.test.ts` uses, for the same reason. */
	const PLOTTED = COMPARISON_PALETTE.map((value) => {
		const named = /^var\(--(.+)-mark\)$/.exec(value);
		if (!named) throw new Error(`COMPARISON_PALETTE entry is not a --*-mark token: ${value}`);
		return named[1];
	});
	const SETS: Record<string, readonly string[]> = {
		'six kinds': KINDS,
		COMPARISON_PALETTE: PLOTTED,
		'energy levels': ENERGY
	};

	/** Prose names a hue by its short label; the stylesheet names it by token. */
	const tokenFor = (short: string, members: readonly string[]) => {
		const hit = members.filter((m) => m === short || m.endsWith(`-${short}`));
		if (hit.length !== 1) throw new Error(`"${short}" does not name one member of [${members}]`);
		return hit[0];
	};

	const rows = [
		...table.matchAll(
			/\| ([^|]+?) \| \*\*(\d\.\d{3})\*\* — ([A-Z][a-z]+), ([a-z]+) ↔ ([a-z]+)\s*\|/g
		)
	];

	it('has a row for each set that is read against itself', () => {
		expect(rows).toHaveLength(Object.keys(SETS).length);
	});

	it.each(rows.map((r) => ({ label: r[1].trim(), figure: r[2], theme: r[3], a: r[4], b: r[5] })))(
		'names the worst shipped pair of $label',
		({ label, figure, theme, a, b }) => {
			const key = Object.keys(SETS).find((k) => label.includes(k));
			if (!key) throw new Error(`DESIGN.md names a set this file does not know: "${label}"`);
			const members = SETS[key];

			// The worst pair over EVERY theme, since the row claims to be the worst
			// shipped one — sweeping a single theme would let a regression on any of
			// the other six pass unseen.
			let worst = { value: Infinity, theme: '', a: '', b: '' };
			for (const t of CONCRETE_APPEARANCE_THEMES) {
				const look = lookupFor(t, 'clementine');
				for (let i = 0; i < members.length; i++) {
					for (let j = i + 1; j < members.length; j++) {
						const value = apart(`var(--${members[i]}-mark)`, `var(--${members[j]}-mark)`, look);
						if (value < worst.value) worst = { value, theme: t, a: members[i], b: members[j] };
					}
				}
			}
			expect(like(worst.value, figure)).toBe(figure);
			expect(worst.theme).toBe(lower(theme));
			expect([worst.a, worst.b].sort()).toEqual(
				[tokenFor(a, members), tokenFor(b, members)].sort()
			);
		}
	);
});

describe('DESIGN.md — what the correction costs the energy scale', () => {
	const claim = section('energy erosion', 'The three stay well apart throughout:', 'floor');
	const lookup = lookupFor('dawn', 'clementine');

	/** low↔medium, medium↔high, low↔high — the order the document prints them. */
	const spread = (suffix: string) =>
		[
			[0, 1],
			[1, 2],
			[0, 2]
		].map(([i, j]) =>
			apart(`var(--${ENERGY[i]}${suffix})`, `var(--${ENERGY[j]}${suffix})`, lookup)
		);

	it('quotes Dawn’s separations before and after the correction, and the erosion', () => {
		const m = one(
			'energy erosion',
			claim,
			/goes (\d\.\d{3}) \/ (\d\.\d{3}) \/ (\d\.\d{3}) raw → (\d\.\d{3}) \/ (\d\.\d{3}) \/ (\d\.\d{3}) corrected, so the worst erosion is (\d\.\d{3})/
		);
		const raw = spread('');
		const corrected = spread('-mark');
		raw.forEach((value, i) => expect(like(value, m[1 + i]), `raw pair ${i}`).toBe(m[1 + i]));
		corrected.forEach((value, i) =>
			expect(like(value, m[4 + i]), `corrected pair ${i}`).toBe(m[4 + i])
		);
		const erosion = Math.max(...raw.map((value, i) => value - corrected[i]));
		expect(like(erosion, m[7])).toBe(m[7]);
	});

	/** The floor the whole paragraph is measured against, and the multiple it
	 *  claims of it — both stated, so neither can drift alone. */
	it('is right about the tightest shipped pair and its headroom', () => {
		const [, tightest] = one(
			'tightest energy pair',
			claim,
			/tightest shipped pair over all seven themes is Contrast's medium↔high at \*\*(\d\.\d{3})\*\*/
		);
		const [, floor] = one('distinctness floor', claim, /(\d\.\d+) floor/);
		const measured = apart(
			'var(--energy-medium-mark)',
			'var(--energy-high-mark)',
			lookupFor('contrast', 'clementine')
		);
		expect(like(measured, tightest)).toBe(tightest);
		expect(measured).toBeGreaterThan(Number(floor));
	});
});

/**
 * The guard has to be able to FAIL, or every assertion above is decoration.
 *
 * Two things are proved here rather than assumed: that {@link section} refuses a
 * missing anchor instead of handing back an empty string nothing can fail on,
 * and that {@link like} reports a disagreement at the precision the document
 * prints — including the two-ten-thousandths case, which is the tightest
 * comparison this file makes and the one a naive tolerance would swallow.
 */
describe('the mechanism itself', () => {
	it('refuses an anchor that has moved rather than passing vacuously', () => {
		expect(() => section('imaginary', 'no such phrase in DESIGN.md', 'x')).toThrow(
			/no longer opens/
		);
		expect(() => section('imaginary', '| Accent ', 'no such closing phrase')).toThrow(
			/no longer closes/
		);
		expect(() => one('imaginary', 'some text', /(\d\.\d\d) nowhere/)).toThrow(/could not find/);
	});

	it('compares at the precision the document prints, not a tolerance', () => {
		expect(like(2.4899567, '2.4900')).toBe('2.4900');
		expect(like(2.4901849, '2.4902')).toBe('2.4902');
		// The dead heat survives four places and dies at two — which is why the
		// document prints these two hues to four and everything else to two.
		expect(like(2.4899567, '2.49')).toBe(like(2.4901849, '2.49'));
		// And a real drift is reported, at either precision.
		expect(like(2.5, '2.49')).not.toBe('2.49');
		expect(like(2.7649572, '2.77')).toBe('2.76');
	});

	it('reads a DESIGN.md that exists and a stylesheet that resolves', () => {
		expect(FLAT.length).toBeGreaterThan(10_000);
		expect(px('var(--primary)', lookupFor('dawn', 'clementine')).a).toBe(1);
	});
});
