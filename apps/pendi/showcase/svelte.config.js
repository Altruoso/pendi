import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: { runes: true },
	// Fully prerendered marketing page — Vercel (or anything) serves `build/`
	// as plain static files. Framework preset: SvelteKit, output dir: build.
	kit: { adapter: adapter() }
};

export default config;
