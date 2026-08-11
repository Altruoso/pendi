// Pre-commit routing. The pure TS/JS packages are formatted + linted by Biome;
// everything else (the Svelte apps/packages and their .ts files, plus root config,
// docs, styles) stays on Prettier. The two sets are mutually exclusive so a file is
// never processed by both (which would fight over style — Biome wins).
//
// IMPORTANT: keep BIOME_DIRS in lockstep with biome.json's `files.includes`. If a
// dir biome.json owns is missing here, Prettier reformats it on commit and biome's
// pre-push format:check then rejects it (they disagree, e.g. on `await import(...)`
// wrapping). Biome is the source of truth for these dirs in every case.
import fs from 'node:fs';
import path from 'node:path';

const BIOME_DIRS = [
	'/apps/pendi/api/',
	'/apps/admin/api/',
	'/apps/discord/bot/',
	'/packages/ts/agent/',
	'/packages/ts/bot-core/',
	'/packages/ts/card-images/',
	'/packages/ts/client/',
	'/packages/ts/types/',
	'/packages/ts/data/',
	'/packages/ts/events/',
	'/packages/ts/engine/',
	'/packages/ts/florasynth/',
	'/packages/ts/presets/',
	'/packages/ts/hltb/',
	'/packages/ts/surreal-better-auth/',
	'/packages/ts/widget-sdk/',
];

const inBiome = (f) => BIOME_DIRS.some((d) => f.includes(d));
const dquote = (files) => files.map((f) => `"${f}"`).join(' ');

// Nearest ancestor dir with a package.json. Prettier must run *inside* the
// owning package: from the repo root it loads root-level plugin versions that
// are incompatible with the Svelte files (`getVisitorKeys` errors) and can't
// resolve package-relative config like `tailwindStylesheet`.
function pkgRoot(file) {
	let dir = path.dirname(file);
	const { root } = path.parse(dir);
	for (;;) {
		if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
		if (dir === root) return dir;
		dir = path.dirname(dir);
	}
}

export default (allFiles) => {
	const biome = allFiles.filter(
		(f) => inBiome(f) && /\.(ts|js|mjs|cjs|json)$/.test(f),
	);
	const prettier = allFiles.filter(
		(f) =>
			!inBiome(f) &&
			/\.(js|ts|jsx|tsx|svelte|json|css|scss|md|html|yml|yaml)$/.test(f),
	);

	const cmds = [];
	// Biome uses one root config + one binary, so it's safe to run from the repo
	// root; it skips paths outside its scope (`--no-errors-on-unmatched`).
	if (biome.length)
		cmds.push(`biome check --write --no-errors-on-unmatched ${dquote(biome)}`);

	// Prettier: group by owning package and run from inside it.
	const byPkg = new Map();
	for (const f of prettier) {
		const root = pkgRoot(f);
		if (!byPkg.has(root)) byPkg.set(root, []);
		byPkg.get(root).push(path.relative(root, f));
	}
	for (const [root, files] of byPkg) {
		const rel = files.map((f) => `'${f}'`).join(' ');
		cmds.push(`sh -c "cd '${root}' && prettier --write ${rel}"`);
	}
	return cmds;
};
