import { defineConfig, devices } from '@playwright/test';

// E2E for the onboarding / auth experience. These run against the REAL stack
// (web + API + SurrealDB + Mailpit) brought up by `docker compose up`
// (`pnpm e2e:up` from the repo root). The global setup waits for the web and
// API to answer before any test runs, and prints how to start them if not.
//
// Specs are named `*.e2e.ts` (not `*.spec.ts`) so the package's Vitest run
// (`pnpm test`) never tries to execute them — only `pnpm test:e2e` does.
const WEB_URL = process.env.E2E_WEB_URL ?? 'http://localhost:5173';

export default defineConfig({
	testDir: './e2e',
	testMatch: '**/*.e2e.ts',
	outputDir: 'test-results',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 2 : undefined,
	timeout: 60_000,
	// The full suite runs every worker against ONE compose stack (one node API,
	// one SurrealDB); at suite scale the earliest readiness assertions can sit
	// behind a burst of plan generations. 15s absorbs saturation without hiding
	// a genuinely stuck page (the test timeout still caps at 60s).
	expect: { timeout: 15_000 },
	globalSetup: './e2e/global-setup',
	reporter: process.env.CI
		? [['github'], ['list'], ['html', { open: 'never' }]]
		: [['list'], ['html', { open: 'never' }]],
	use: {
		baseURL: WEB_URL,
		trace: 'on-first-retry',
		screenshot: 'only-on-failure',
		video: 'retain-on-failure'
	},
	projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
