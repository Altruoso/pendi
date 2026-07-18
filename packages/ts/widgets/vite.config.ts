import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [sveltekit()],
	test: {
		// Only the source copies — svelte-package mirrors tests into
		// .svelte-kit/__package__ and dist, and running those would triple the
		// suite and let a stale dist build mask a red src.
		include: ['src/**/*.test.ts']
	}
});
