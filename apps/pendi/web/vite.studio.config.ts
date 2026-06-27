import path from 'node:path';
import { defineConfig } from 'vite';

// Standalone build for the isolated Tree Studio page. It is NOT part of the
// SvelteKit SPA (which is one shared index.html and can't carry per-route
// headers). We bundle it separately into static/tree-studio/ so the SvelteKit
// build copies it to the final output; the host serves that path with COOP/COEP.
// Vendored engine glue (engine.js, florasynth.js, florasynth.wasm), textures and
// preset params live in tree-studio/public and are copied verbatim.
const here = import.meta.dirname;

export default defineConfig({
	root: path.resolve(here, 'tree-studio'),
	base: '/tree-studio/',
	publicDir: 'public',
	build: {
		outDir: path.resolve(here, 'static/tree-studio'),
		emptyOutDir: true,
		target: 'esnext',
		sourcemap: false
	}
});
