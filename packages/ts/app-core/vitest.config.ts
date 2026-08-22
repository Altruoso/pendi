import { defineConfig } from 'vitest/config';

// Standalone, deliberately bypassing vite.config.ts and its SvelteKit plugin:
// the unit tests here cover PURE modules, so there is no $app/$lib resolution and
// no component mounting, and test files import their subjects relatively.
export default defineConfig({
	test: {
		include: ['src/**/*.test.ts']
	}
});
