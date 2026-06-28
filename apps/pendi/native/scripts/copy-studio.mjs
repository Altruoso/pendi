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
import { rmSync, cpSync, existsSync } from 'node:fs';

const copies = [
	['../../web/static/tree-studio/', '../static/tree-studio/', true],
	['../../web/static/florasynth/', '../static/florasynth/', false]
];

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
}
console.log('copied tree-studio + florasynth assets into native static/');
