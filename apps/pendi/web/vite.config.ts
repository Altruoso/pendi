import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Read env (incl. PUBLIC_API_URL, baked at build time) from the monorepo root .env.
export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	envDir: '../../..'
});
