import path from 'node:path';
import { defineConfig } from 'vite';

// Standalone build for the isolated Tree Studio page. It is NOT part of the
// SvelteKit SPA (which is one shared index.html and can't carry per-route
// headers). We bundle it separately into static/tree-studio/ so the SvelteKit
// build copies it to the final output; the host serves that path with COOP/COEP.
// Vendored engine glue (engine.js, florasynth.js, florasynth.wasm), textures and
// preset params live in tree-studio/public and are copied verbatim.
const here = import.meta.dirname;

// The native shell ships this SAME bundle and builds it from this same config,
// so it needs the output in its own package rather than here: it passes
// PENDI_STUDIO_OUT_DIR (see apps/pendi/native/scripts/build-studio.mjs). Without
// that both shells' builds target this one directory, and `emptyOutDir` below
// lets whichever starts second delete the other's chunks mid-write — turbo runs
// @pendi/web#build and @pendi/native#build concurrently, since neither declares
// the other as a dependency.
const outDir = process.env.PENDI_STUDIO_OUT_DIR
	? path.resolve(process.env.PENDI_STUDIO_OUT_DIR)
	: path.resolve(here, 'static/tree-studio');

export default defineConfig({
	root: path.resolve(here, 'tree-studio'),
	base: '/tree-studio/',
	publicDir: 'public',
	build: {
		outDir,
		emptyOutDir: true,
		target: 'esnext',
		sourcemap: false
	}
});
