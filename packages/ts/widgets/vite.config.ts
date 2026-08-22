import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// Tailwind is for the DEV GALLERY only (`src/routes`, outside the published
	// `files`). The library ships utility classes for the consuming app's Tailwind
	// build to pick up via `lib/app.css`'s `@source "../dist"`, never its own CSS.
	plugins: [tailwindcss(), sveltekit()],
	test: {
		// Only the source copies — svelte-package mirrors tests into
		// .svelte-kit/__package__ and dist, and running those would triple the
		// suite and let a stale dist build mask a red src.
		include: ['src/**/*.test.ts']
	}
});
