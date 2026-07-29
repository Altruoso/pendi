#!/usr/bin/env node
/**
 * Fails if an em dash (U+2014) appears anywhere under the paths below.
 *
 * House style has no em dash in it, and the landing is the surface where that
 * matters most: its copy is the product's voice, and a stray dash in a string
 * ships to a search result or a social card. One had to be reported by hand
 * before anyone noticed, so this is the cheap version of noticing.
 *
 * Scoped rather than repo-wide on purpose. The rest of the tree holds ~9,000
 * em dashes, almost all of them in `docs/` prose that predates the rule, and a
 * gate nobody can pass is a gate everybody learns to bypass. Widen SCOPE when a
 * directory has actually been cleared, not before.
 *
 * The check is deliberately dumb: it does not try to tell copy from comments.
 * Distinguishing them means parsing `<!-- -->` and block comments per file
 * type, which misfires on continuation lines and would either wave through a
 * real one or block a harmless one. "None at all, in these directories" is a
 * rule with no edge cases, and the comments in scope have been rewritten to
 * satisfy it.
 *
 * Note this targets U+2014 ONLY. The en dash (U+2013) is the correct character
 * for a numeric range ("0–1") and is left alone.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;

const SCOPE = ['apps/pendi/landing/src', 'apps/pendi/landing/static'];

/** Binary and generated paths, where a match would be meaningless or unfixable. */
const SKIP_DIR = new Set(['node_modules', '.svelte-kit', 'build', 'dist', '.turbo']);
const TEXT = /\.(svelte|ts|js|mjs|cjs|css|html|json|txt|xml|md)$/;

const EM_DASH = '—';

function* walk(dir) {
	for (const entry of readdirSync(dir)) {
		if (SKIP_DIR.has(entry)) continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) yield* walk(path);
		else if (TEXT.test(entry)) yield path;
	}
}

const hits = [];
for (const scope of SCOPE) {
	for (const file of walk(join(ROOT, scope))) {
		readFileSync(file, 'utf8')
			.split('\n')
			.forEach((line, i) => {
				if (line.includes(EM_DASH)) {
					hits.push({ file: relative(ROOT, file), line: i + 1, text: line.trim() });
				}
			});
	}
}

if (hits.length) {
	console.error(`\nEm dash (U+2014) found in ${hits.length} place(s). House style has none.\n`);
	for (const h of hits) console.error(`  ${h.file}:${h.line}\n    ${h.text.slice(0, 120)}`);
	console.error(
		'\nRewrite the sentence rather than swapping the character: a comma in place of' +
			'\nan em dash usually leaves a splice. A colon, a full stop, or parentheses' +
			'\nnormally read better than either.\n'
	);
	process.exit(1);
}
