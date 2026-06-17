// Pre-commit routing. The 10 pure TS/JS packages are formatted + linted by
// Biome; everything else (the Svelte apps/packages and their .ts files, plus
// root config, docs, styles) stays on Prettier. The two sets are mutually
// exclusive so a file is never processed by both (which would fight over style).
const BIOME_DIRS = [
	'/apps/pendi/api/',
	'/apps/admin/api/',
	'/packages/ts/agent/',
	'/packages/ts/client/',
	'/packages/ts/types/',
	'/packages/ts/data/',
	'/packages/ts/engine/',
	'/packages/ts/presets/',
	'/packages/ts/hltb/',
	'/packages/ts/surreal-better-auth/',
];

const inBiome = (f) => BIOME_DIRS.some((d) => f.includes(d));
const quote = (files) => files.map((f) => `"${f}"`).join(' ');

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
	// Biome skips any path outside its configured scope (--no-errors-on-unmatched),
	// so passing e.g. a package.json that isn't in scope is harmless.
	if (biome.length)
		cmds.push(`biome check --write --no-errors-on-unmatched ${quote(biome)}`);
	if (prettier.length) cmds.push(`prettier --write ${quote(prettier)}`);
	return cmds;
};
