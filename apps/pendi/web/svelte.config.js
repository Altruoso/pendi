import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	// Client/SPA app — talks to the Pendi API (hosted or self-hosted). See docs/ARCHITECTURE.md.
	// env.dir points at the monorepo root so PUBLIC_API_URL is read from the shared .env.
	kit: {
		adapter: adapter({ fallback: 'index.html' }),
		env: { dir: '../../..' }
	}
};

export default config;
