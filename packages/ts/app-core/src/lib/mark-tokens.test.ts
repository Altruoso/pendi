import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * **Every kind hue drawn as a mark is drawn from the `-mark` family.**
 *
 * A colour drawn ON a surface — a bar, a series line, a dot, an icon, a 4px
 * accent rule — is a graphical object and owes 3:1 against that surface (WCAG
 * 2.2 non-text). The raw `--kind-*` hues are not tuned for that job: they are
 * soft block tints meant to sit UNDER text, and on Dawn four of the six fall
 * short as a solid bar (break 2.49, movement 2.65, connection 2.74, personal
 * 2.77), with the two cross-budget lenses the faintest of all (`--mind` 2.49 and
 * `--leisure` 2.74 measured bare against the page). `@pendi/ui`'s app.css gives
 * each one a `-mark` sibling — the same hue and chroma moved in lightness only,
 * by the smallest step that clears the floor, and IDENTITY wherever the raw hue
 * already clears — held there for every theme by that package's
 * `token-contrast.test.ts`.
 *
 * So `-mark` is never the wrong choice and the raw hue is never the right one
 * for a mark, which is what makes this a flat rule with no exemption list rather
 * than a judgement per call site.
 *
 * **A scan, for the reason `plate-section-unlink.test.ts` is one**: these are
 * literals inside `.svelte` attributes, this package has no component-rendering
 * harness, and even with one the assertion would be about a computed colour on a
 * theme rather than about which token was named. The way it regresses is
 * somebody typing the shorter name — `comparison-palette.ts` pins the same rule
 * on the chart palette from the other side, and this covers everything that
 * hands a colour to a component instead.
 *
 * `--primary` is deliberately NOT in this rule. It is tuned as a button FILL and
 * has legitimate uses as one (a chat bubble's background, a 60%-alpha outline),
 * and as small link text it owes 4.5:1, which no member of the mark family
 * reaches. Its mark uses are corrected individually where they are marks.
 */
const ROOT = 'src/lib';

function svelteFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const path = `${dir}/${e.name}`;
		if (e.isDirectory()) return svelteFiles(path);
		return e.isFile() && e.name.endsWith('.svelte') ? [path] : [];
	});
}

/**
 * Every `var(--kind-…)`, `var(--leisure)` or `var(--mind)` that is NOT the
 * `-mark` sibling — the interpolated `var(--kind-{expr})` two surfaces build
 * from a block's own kind included.
 *
 * The suffix is checked on the captured name rather than with a lookahead
 * inside the pattern, because a character class wide enough to hold `{b.kind}`
 * is also wide enough to hold `-mark`, so the lookahead simply backtracks past
 * it and every corrected token reads as an offender. The last test below is
 * what caught exactly that.
 */
const HUE_TOKEN = /var\(--(kind-[^)]*|leisure|mind)\)/g;

function rawHues(text: string): string[] {
	return [...text.matchAll(HUE_TOKEN)]
		.filter(([, name]) => !name.endsWith('-mark'))
		.map(([whole]) => whole);
}

describe('kind hues reach a component only through the mark family', () => {
	it('finds the .svelte files to scan at all', () => {
		// Without this the sweep below passes vacuously the day the layout moves.
		const files = svelteFiles(ROOT);
		expect(files.length).toBeGreaterThan(50);
		expect(files).toContain('src/lib/components/goals/balance-section.svelte');
	});

	it('leaves no raw kind hue anywhere a mark is drawn', () => {
		const offenders = svelteFiles(ROOT).flatMap((f) =>
			rawHues(readFileSync(f, 'utf8')).map((h) => `${f}: ${h}`)
		);
		expect(offenders).toEqual([]);
	});

	/** The rule has to be able to FAIL, and to pass the corrected forms, or the
	 *  sweep above proves nothing about the pattern — only that the tree happens
	 *  to be clean today. Both halves are load-bearing: a first cut of this
	 *  pattern flagged every `-mark` token as an offender, which the sweep could
	 *  not have told anybody because the sweep was red for the same reason. */
	it('catches a raw hue and passes its corrected sibling', () => {
		expect(rawHues('color="var(--kind-work)"')).toEqual(['var(--kind-work)']);
		expect(rawHues('style="background: var(--kind-{b.kind})"')).toEqual(['var(--kind-{b.kind})']);
		expect(rawHues('color="var(--mind)"')).toEqual(['var(--mind)']);
		expect(rawHues('color="var(--leisure)"')).toEqual(['var(--leisure)']);

		expect(rawHues('color="var(--kind-work-mark)"')).toEqual([]);
		expect(rawHues('accent="var(--kind-{block.kind}-mark)"')).toEqual([]);
		expect(rawHues('color="var(--leisure-mark)"')).toEqual([]);
		expect(rawHues('color="var(--mind-mark)"')).toEqual([]);
	});
});
