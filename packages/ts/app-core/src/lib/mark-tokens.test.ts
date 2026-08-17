import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * **A kind hue drawn as a MARK is drawn from the `-mark` family — in both
 * spellings, and with the two exempt classes named rather than assumed.**
 *
 * A colour drawn ON a surface — a bar, a series line, a dot, an icon, a 4px
 * accent rule — is a graphical object and owes 3:1 against that surface (WCAG
 * 2.2 non-text). The raw `--kind-*` hues are not tuned for that job: they are
 * soft block tints meant to sit UNDER text, and measured against Dawn's paper
 * four of the six fall short as a solid mark (break 2.50, movement 2.67,
 * connection 2.76, personal 2.77; work 3.22 and rest clear it), with the
 * cross-budget lens `--mind` at 2.49 the faintest of the eight and `--leisure`
 * at 2.75 among the shortfalls. `@pendi/ui`'s app.css gives each one a `-mark`
 * sibling — same hue and chroma, moved in lightness only, by the smallest step
 * that clears the floor, and IDENTITY wherever the raw hue already clears (so
 * `--kind-work-mark` is `var(--kind-work)` in every theme). That is what makes
 * `-mark` never the wrong choice for a mark.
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
