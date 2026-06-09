import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Read env (incl. PUBLIC_API_URL, the default API for the native app) from the
// monorepo root .env.
export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	envDir: '../../..'
});
