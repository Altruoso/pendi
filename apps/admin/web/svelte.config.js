import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	},
	// Internal admin console — a client-only SPA that talks to the admin API
	// (cross-user, allowlist-gated). env.dir points at the monorepo root so the
	// PUBLIC_* vars are read from the shared .env.
	kit: {
		adapter: adapter({ fallback: 'index.html' }),
		env: { dir: '../../..' }
	}
};

export default config;
