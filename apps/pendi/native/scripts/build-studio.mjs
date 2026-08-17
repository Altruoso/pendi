// Put the shared, web-authored tree assets into this shell's static dir so the
// native build serves them too:
//   - /tree-studio/  — the studio bundle. Its source and its vite config live in
//     @pendi/web; both shells ship the SAME bundle, it picks the wasm worker
//     (web) or the native FFI engine (Tauri) at runtime. We build it STRAIGHT
//     INTO this package (PENDI_STUDIO_OUT_DIR, read by that config) instead of
//     letting it land in @pendi/web's static/ and copying from there. Two
//     reasons: the config sets `emptyOutDir`, and turbo starts @pendi/web#build
//     and @pendi/native#build at the same moment because neither declares the
//     other as a dependency — so a shared output directory means one build
//     empties it while the other is writing or reading it.
//   - /florasynth/   — the bark/foliage textures the Tree WIDGET loads from
//     /florasynth/textures/ (committed assets in @pendi/web's static/, so no
//     build writes them). Without these the widget renders untextured (foliage
//     with a missing alpha texture goes invisible) in the native window.
// Run from this app's package.json `build:studio`; it builds what it needs, so
// it does not require @pendi/web to have been built first.
import { rmSync, cpSync, existsSync, chmodSync, statSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const studioOut = fileURLToPath(new URL('../static/tree-studio/', import.meta.url));

// Force readable modes on BOTH trees this script puts in static/. Copying into a
// macOS Docker bind mount (the dev container's `static/`) can read the written
// files back as `--w-------`, so adapter-static's prerender walk then throws
// EACCES on `statSync`. An explicit chmod sticks where the implicit copy mode
// doesn't; a no-op on a normal FS. The built studio tree needs this as much as
// the copied one: 27 of its 31 files are `tree-studio/public` copied verbatim by
// vite's publicDir step — the same copy primitive — and only 4 (index.html plus
// the assets/ chunks) are written by the bundler.
function makeReadable(path) {
	const st = statSync(path);
	if (st.isDirectory()) {
		chmodSync(path, 0o755);
		for (const name of readdirSync(path)) makeReadable(join(path, name));
	} else {
		chmodSync(path, 0o644);
	}
}

const built = spawnSync('pnpm', ['--filter', '@pendi/web', 'build:studio'], {
	stdio: 'inherit',
	env: { ...process.env, PENDI_STUDIO_OUT_DIR: studioOut }
});
if (built.error) {
	console.error(built.error.message);
	process.exit(1);
}
if (built.status !== 0) process.exit(built.status ?? 1);
makeReadable(studioOut);

const src = new URL('../../web/static/florasynth/', import.meta.url);
const dest = new URL('../static/florasynth/', import.meta.url);
if (!existsSync(src)) {
	console.error('missing ../../web/static/florasynth/');
	process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
cpSync(src, dest, { recursive: true });
makeReadable(fileURLToPath(dest));

console.log('built tree-studio + copied florasynth assets into native static/');
