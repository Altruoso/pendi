// Copy the shared, web-hosted tree assets into this shell's static dir so the
// native build serves them too:
//   - /tree-studio/  — the studio bundle (built by @pendi/web's `build:studio`);
//     both shells ship the SAME bundle, it picks the wasm worker (web) or the
//     native FFI engine (Tauri) at runtime.
//   - /florasynth/   — the bark/foliage textures the Tree WIDGET loads from
//     /florasynth/textures/ (committed assets in @pendi/web's static/). Without
//     these the widget renders untextured (foliage with a missing alpha texture
//     goes invisible) in the native window.
// Run after @pendi/web build:studio; see this app's package.json `build:studio`.
import { rmSync, cpSync, existsSync, chmodSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const copies = [
	['../../web/static/tree-studio/', '../static/tree-studio/', true],
	['../../web/static/florasynth/', '../static/florasynth/', false]
];

// Force readable modes on the copied tree. `cpSync` into a macOS Docker bind mount
// (the dev container's `static/`) can read the written files back as `--w-------`,
// so adapter-static's prerender walk then throws EACCES on `statSync`. An explicit
// chmod sticks where the implicit copy mode doesn't; a no-op on a normal FS.
function makeReadable(path) {
	const st = statSync(path);
	if (st.isDirectory()) {
		chmodSync(path, 0o755);
		for (const name of readdirSync(path)) makeReadable(join(path, name));
	} else {
		chmodSync(path, 0o644);
	}
}

for (const [from, to, builtArtifact] of copies) {
	const src = new URL(from, import.meta.url);
	const dest = new URL(to, import.meta.url);
	if (!existsSync(src)) {
		const hint = builtArtifact ? ' — run `pnpm --filter @pendi/web build:studio` first' : '';
		console.error(`missing ${from}${hint}`);
		process.exit(1);
	}
	rmSync(dest, { recursive: true, force: true });
	cpSync(src, dest, { recursive: true });
	makeReadable(fileURLToPath(dest));
}
console.log('copied tree-studio + florasynth assets into native static/');
