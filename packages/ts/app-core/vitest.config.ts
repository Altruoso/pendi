import { defineConfig } from 'vitest/config';

// Standalone vitest config (mirrors @pendi/types' setup): unit tests here
// cover PURE modules (e.g. manage-routing.ts), so we deliberately bypass
// vite.config.ts and its SvelteKit plugin — no $app/$lib resolution, no
// component mounting. Test files import their subjects relatively.
export default defineConfig({
	test: {
		include: ['src/**/*.test.ts']
	}
});
