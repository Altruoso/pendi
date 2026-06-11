import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Read env (incl. PUBLIC_API_URL, the default API for the native app) from the
// monorepo root .env. TAURI_ENV_* exposes the target platform at build time so
// the UI can branch desktop/mobile without an os plugin.
//
// TAURI_DEV_HOST is set by the Tauri CLI during mobile dev: the phone/emulator
// loads the frontend from this machine, so vite must listen on the LAN address
// and point HMR's websocket at it.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	envDir: '../../..',
	envPrefix: ['VITE_', 'PUBLIC_', 'TAURI_ENV_'],
	// @surrealdb/wasm is ESM + .wasm assets; esbuild prebundling mangles it.
	optimizeDeps: { exclude: ['@surrealdb/wasm'] },
	build: { target: 'esnext' },
	server: {
		port: 5176,
		strictPort: true,
		host: host || false,
		hmr: host ? { protocol: 'ws', host, port: 5177 } : undefined
	}
});
