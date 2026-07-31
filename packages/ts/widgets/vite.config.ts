import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// Tailwind is here for the DEV GALLERY only (`src/routes`, which `files`
	// excludes from the published package). The library itself ships utility
	// classes for the consuming app's Tailwind build to pick up via
	// `lib/app.css`'s `@source "../dist"`; it never compiles its own CSS. Same
	// versions @pendi/ui already uses, so this adds no package to the workspace.
	plugins: [tailwindcss(), sveltekit()],
	test: {
		// Only the source copies — svelte-package mirrors tests into
		// .svelte-kit/__package__ and dist, and running those would triple the
		// suite and let a stale dist build mask a red src.
		include: ['src/**/*.test.ts']
	}
});
