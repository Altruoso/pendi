import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Read env (incl. PUBLIC_API_URL, the default API for the native app) from the
// monorepo root .env. TAURI_ENV_* exposes the target platform at build time so
// the UI can branch desktop/mobile without an os plugin.
export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	envDir: '../../..',
	envPrefix: ['VITE_', 'PUBLIC_', 'TAURI_ENV_'],
	// @surrealdb/wasm is ESM + .wasm assets; esbuild prebundling mangles it.
	optimizeDeps: { exclude: ['@surrealdb/wasm'] },
	build: { target: 'esnext' }
});
