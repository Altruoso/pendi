import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	contrastRatio,
	quantise,
	resolveRgba,
	stylesheetCascade,
	type TokenLookup
} from '@pendi/engine';
import { describe, expect, it } from 'vitest';

/**
 * **A kind hue drawn as a MARK is drawn from the `-mark` family — in both
 * spellings, and with the two exempt classes named rather than assumed.**
 *
 * A colour drawn ON a surface — a bar, a series line, a dot, an icon, a 4px
 * accent rule — is a graphical object and owes 3:1 against that surface (WCAG
 * 2.2 non-text). The raw `--kind-*` hues are not tuned for that job: they are
 * soft block tints meant to sit UNDER text, and measured against Dawn's paper
 * four of the six fall short as a solid mark (break 2.49, movement 2.65,
 * connection 2.74, personal 2.76; work 3.21 and rest 3.12 clear it), as do both
 * cross-budget lenses (`--mind` 2.49, `--leisure` 2.74).
 *
 * **`--mind` and `--kind-break` are in a dead heat** — 2.4900 against 2.4902,
 * two ten-thousandths apart — and the figures are printed to two places here
 * only because that is how `DESIGN.md:528` prints them. Rounding one to 2.50
 * erases a tie both that document and `token-contrast.test.ts:178` spend a
 * sentence on, so the numbers above are copied from it rather than re-derived.
 *
 * `@pendi/ui`'s app.css gives each one a `-mark` sibling — same hue and chroma,
 * moved in lightness only, by the smallest step that clears the floor, and
 * IDENTITY wherever the raw hue already clears (so `--kind-work-mark` is
 * `var(--kind-work)` in every theme). That is what makes `-mark` never the wrong
 * choice for a mark.
 *
 * **Two classes are held back by DESIGN.md and are exempt here by name, not by
 * oversight:**
 *
 *  1. **A translucent wash** — `color-mix(… 12%, transparent)`, `bg-…/15`. It
 *     composites against whatever is behind it, so it needs its own measurement
 *     against that composite and the mark family's figure says nothing about it.
 *  2. **Small kind-coloured TEXT.** Text under 18.66px owes 4.5:1 and no member
 *     of the mark family reaches it, so swapping the token there would trade a
 *     known shortfall for a shortfall that looks corrected. Those sites are
 *     listed in {@link SMALL_TEXT_HOLDOUTS} so the list can be argued with.
 *
 * **A scan, for the reason `plate-section-unlink.test.ts` is one**: these are
 * literals in `.svelte` attributes and class strings, this package has no
 * component-rendering harness, and even with one the assertion would be about a
 * computed colour on one theme rather than about which token was named. It
 * covers BOTH spellings — `var(--kind-…)` and the Tailwind utility that resolves
 * to the same token — because a first cut checked only the first and reported
 * "every kind hue" while two icon marks sat in the second.
 *
 * `--primary` is deliberately outside this rule. It is tuned as a button FILL
 * and has legitimate uses as one, and as small link text it owes 4.5:1 too; its
 * mark uses are corrected individually where they are marks.
 */
const ROOT = 'src/lib';

/**
 * Kind-coloured SMALL TEXT, which no mark member can fix — see class 2 above.
 * Anything here is a known shortfall carried deliberately; anything NOT here is
 * a mark and must use the `-mark` token.
 */
const SMALL_TEXT_HOLDOUTS = [
	// An 11px "Going" chip beside a check icon; the label beside it carries the
	// meaning, so the colour is not the sole carrier.
	'src/lib/components/circles/hangout-row.svelte:text-kind-connection'
] as const;

function svelteFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = `${dir}/${e.name}`;
		if (e.isDirectory()) return svelteFiles(path);
		return e.isFile() && e.name.endsWith('.svelte') ? [path] : [];
	});
}

/**
 * The CSS-variable spelling: every `var(--kind-…)`, `var(--leisure)` or
 * `var(--mind)`, the interpolated `var(--kind-{expr})` two surfaces build from a
 * block's own kind included.
 *
 * The `-mark` suffix is checked on the captured name rather than with a
 * lookahead inside the pattern, because a character class wide enough to hold
 * `{b.kind}` is also wide enough to hold `-mark`, so the lookahead simply
 * backtracks past it and every corrected token reads as an offender. The last
 * test below is what caught exactly that.
 */
const VAR_TOKEN = /var\(--(kind-[^)]*|leisure|mind)\)/g;

/**
 * The Tailwind spelling, which resolves to the very same token through the
 * `@theme inline` block. `bg-…/15` and friends are washes (class 1) and are
 * matched but filtered by the alpha suffix.
 *
 * The trailing `(?![\w-])` is what excludes the corrected sibling, and a plain
 * `\b` cannot do it: a hyphen is a non-word character, so `\b` succeeds right
 * inside `text-kind-connection-mark` and reports the very token that fixed the
 * site. The name class cannot contain a hyphen, so there is nothing to give
 * back and the whole match fails, which is the intent.
 */
const UTILITY_TOKEN =
	/\b(?:text|bg|border|fill|stroke|ring|decoration|outline|shadow|from|via|to)-(kind-[a-z]+|leisure|mind)(\/\d+)?(?![\w-])/g;

/** Every raw-hue mark in one piece of source, in either spelling. A `color-mix`
 *  line and an alpha-suffixed utility are washes and are left alone. */
function rawHueMarks(text: string): string[] {
	const out: string[] = [];
	for (const line of text.split('\n')) {
		if (line.includes('color-mix(')) continue;
		for (const [whole, name] of line.matchAll(VAR_TOKEN)) {
			if (!name.endsWith('-mark')) out.push(whole);
		}
		for (const [whole, , alpha] of line.matchAll(UTILITY_TOKEN)) {
			// An alpha suffix makes it a wash; the corrected sibling never reaches
			// here at all, because the pattern's own lookahead refuses it.
			if (!alpha) out.push(whole);
		}
	}
	return out;
}

const isHoldout = (file: string, hit: string) =>
	SMALL_TEXT_HOLDOUTS.some((h) => h === `${file}:${hit}`);

/**
 * The hues this file's docstring cites, in the order it cites them.
 *
 * The LIST is this file's own claim — these are the tokens it chose to explain
 * itself with. The FIGURES beside them are not this file's to choose, and are
 * measured below.
 */
const CITED = [
	'kind-break',
	'kind-movement',
	'kind-connection',
	'kind-personal',
	'kind-rest',
	'kind-work',
	'mind',
	'leisure'
] as const;

/** `@pendi/ui`'s stylesheet, the source of every figure in the docstring above.
 *  Read from the sibling package's source, the way `@pendi/card-images`'
 *  `theme-tokens.test.ts` reads it. */
const APP_CSS = resolve(dirname(fileURLToPath(import.meta.url)), '../../../ui/src/lib/app.css');

const dawn = stylesheetCascade(readFileSync(APP_CSS, 'utf8'))({
	theme: 'dawn',
	accent: 'clementine',
	style: 'default',
	appFont: 'default',
	dark: false
});
const lookup: TokenLookup = (name) => dawn[name];

/**
 * One hue's contrast against Dawn's paper, on the colours a screen paints.
 *
 * QUANTISED — both sides rounded to 8 bits per channel — which is the convention
 * DESIGN.md states beside the ranking and `token-contrast.test.ts` measures
 * everywhere. It is not cosmetic here: unquantised, `--kind-personal` reads 2.77
 * and the dead heat below is 0.0079 wide instead of 0.0002.
 */
const onDawnPaper = (hue: string): number =>
	contrastRatio(
		quantise(resolveRgba(`var(--${hue})`, lookup)),
		quantise(resolveRgba('var(--background)', lookup))
	);

/**
 * Dawn's measured contrast for each token this file talks about — DERIVED from
 * app.css, not transcribed from anywhere.
 *
 * It used to be a pinned table "quoted from DESIGN.md", and that is exactly how
 * it went wrong: the pin said `--kind-personal` was 2.77, DESIGN.md said 2.77,
 * the two agreed, the test was green, and both were false — the stylesheet
 * measures 2.76. A relay can only catch a figure that disagrees with the
 * document it was relayed from, never one the document itself got wrong. So the
 * numbers now come from the only thing that cannot be mistaken about them, and
 * the assertions below check the two documents against THAT.
 */
const DAWN_CONTRAST = Object.fromEntries(
	CITED.map((hue) => [hue, onDawnPaper(hue).toFixed(2)])
) as Record<(typeof CITED)[number], string>;

const DESIGN_MD = '../../../DESIGN.md';

describe('kind hues reach a mark only through the mark family', () => {
	it('finds the .svelte files to scan at all', () => {
		// Without this the sweep below passes vacuously the day the layout moves.
		const files = svelteFiles(ROOT);
		expect(files.length).toBeGreaterThan(50);
		expect(files).toContain('src/lib/components/goals/balance-section.svelte');
	});

	it('leaves no raw kind hue on a mark, in either spelling', () => {
		const offenders = svelteFiles(ROOT).flatMap((f) =>
			rawHueMarks(readFileSync(f, 'utf8'))
				.filter((h) => !isHoldout(f, h))
				.map((h) => `${f}: ${h}`)
		);
		expect(offenders).toEqual([]);
	});

	/**
	 * **The figures in the docstring above are app.css's, and so are DESIGN.md's.**
	 *
	 * The reason the whole `-mark` family exists is a set of measurements, and
	 * this file explains itself with them — so a wrong number here is a wrong
	 * argument, and two documents of record quietly agreeing on a false one is
	 * worse than either being silent. That is what happened: figures were relayed
	 * from one reading into both, and this test passed on their agreement with
	 * each other while both disagreed with the stylesheet.
	 *
	 * So neither document is the reference any more. Both are checked against a
	 * fresh measurement of app.css, which is the only party to this that cannot be
	 * wrong about it.
	 *
	 * The dead heat is asserted separately because ROUNDING is how it dies.
	 * `--mind` and `--kind-break` are 0.0002 apart, and printing break as 2.50
	 * beside mind's 2.49 turns a tie both DESIGN.md and `token-contrast.test.ts`
	 * spend a sentence on into an ordering that was never measured.
	 */
	it('quotes app.css’s measurements rather than figures of its own', () => {
		const design = readFileSync(DESIGN_MD, 'utf8');
		const whole = readFileSync('src/lib/mark-tokens.test.ts', 'utf8');
		// **The DOCSTRING, not the file.** Every literal this test looks for also
		// appears in this test — so scanning the whole file, it finds its own
		// assertions and passes with the prose gutted. It did: deleting the dead
		// heat from the explanation left the check green, because the check was
		// reading itself.
		const prose = whole.slice(0, whole.indexOf('const ROOT'));
		expect(prose.length).toBeGreaterThan(500);
		const esc = (f: string) => f.replace('.', '\\.');

		for (const [token, figure] of Object.entries(DAWN_CONTRAST)) {
			// DESIGN.md prints `--token N.NN` (mind and break to four places).
			expect(design, `DESIGN.md should measure --${token}`).toMatch(
				new RegExp('`--' + token + '`\\s+' + esc(figure))
			);
			// And the docstring quotes that same figure for it — the kinds by their
			// short name, the two lenses by their token.
			const shortName = token.replace('kind-', '');
			expect(prose, `the docstring should quote ${shortName} as ${figure}`).toMatch(
				new RegExp('\\b' + shortName + '`?\\s+' + esc(figure))
			);
		}

		// The tie itself, which rounding is how you lose. Both four-place figures
		// are measured too, so the pair cannot drift apart in the two documents
		// while still looking like a tie in each.
		const mind = onDawnPaper('mind').toFixed(4);
		const brk = onDawnPaper('kind-break').toFixed(4);
		expect(Math.abs(Number(mind) - Number(brk))).toBeLessThan(0.001);
		for (const doc of [design, prose]) {
			expect(doc).toContain('dead heat');
			expect(doc).toContain(mind);
			expect(doc).toContain(brk);
		}
	});

	/** The hold-out list has to name something real, or it is a hole that grows
	 *  quietly: an entry for a site that no longer says that would let a genuine
	 *  offender through under the same key. */
	it('keeps its hold-out list honest', () => {
		for (const entry of SMALL_TEXT_HOLDOUTS) {
			const [file, hit] = entry.split(':');
			expect(rawHueMarks(readFileSync(file, 'utf8'))).toContain(hit);
		}
	});

	/**
	 * The rule has to be able to FAIL, to pass the corrected forms, and to leave
	 * the two exempt classes alone — otherwise the sweep proves nothing about the
	 * pattern, only that the tree happens to be clean today. All three halves are
	 * load-bearing: a first cut flagged every `-mark` token as an offender, which
	 * the sweep could not have reported because it was red for the same reason,
	 * and a second could not see the Tailwind spelling at all.
	 */
	it('catches both spellings, passes their corrected siblings, and exempts a wash', () => {
		expect(rawHueMarks('color="var(--kind-work)"')).toEqual(['var(--kind-work)']);
		expect(rawHueMarks('style="background: var(--kind-{b.kind})"')).toEqual([
			'var(--kind-{b.kind})'
		]);
		expect(rawHueMarks('color="var(--mind)"')).toEqual(['var(--mind)']);
		expect(rawHueMarks('<Check class="size-6 text-kind-connection" />')).toEqual([
			'text-kind-connection'
		]);
		expect(rawHueMarks('<span class="border-leisure">')).toEqual(['border-leisure']);

		expect(rawHueMarks('color="var(--kind-work-mark)"')).toEqual([]);
		expect(rawHueMarks('accent="var(--kind-{block.kind}-mark)"')).toEqual([]);
		expect(rawHueMarks('color="var(--leisure-mark)"')).toEqual([]);
		expect(rawHueMarks('<Check class="text-kind-connection-mark" />')).toEqual([]);

		// Class 1, both spellings: a wash composites and needs its own measurement.
		expect(
			rawHueMarks('style="background: color-mix(in oklch, var(--kind-rest) 12%, transparent)"')
		).toEqual([]);
		expect(rawHueMarks('<div class="bg-kind-connection/15">')).toEqual([]);
	});
});
