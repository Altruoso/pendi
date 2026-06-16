import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Read env (incl. the PUBLIC_* admin/Pendi API URLs, baked at build time) from the
// monorepo root .env.
export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	envDir: '../../..'
});
