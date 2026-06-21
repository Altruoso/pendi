import { request } from '@playwright/test';
import { API_URL, MAILPIT_URL, WEB_URL } from './helpers';

// Poll an endpoint until it answers 200, or fail with a message that tells the
// developer exactly how to bring the stack up. Keeps the suite from emitting a
// wall of confusing per-test failures when nothing is running.
async function waitForOk(label: string, url: string, timeoutMs = 120_000): Promise<void> {
	const ctx = await request.newContext();
	const deadline = Date.now() + timeoutMs;
	let last = 'no response';
	try {
		while (Date.now() < deadline) {
			try {
				const res = await ctx.get(url, { timeout: 5_000 });
				if (res.ok()) return;
				last = `HTTP ${res.status()}`;
			} catch (err) {
				last = err instanceof Error ? err.message : String(err);
			}
			await new Promise((r) => setTimeout(r, 1_000));
		}
	} finally {
		await ctx.dispose();
	}
	throw new Error(
		`${label} is not reachable at ${url} (last: ${last}).\n` +
			'Bring the stack up first — from the repo root run:\n' +
			'  pnpm e2e:up      # docker compose up -d (api, web, db, mailpit, …)\n' +
			'and wait for it to finish building, then re-run the tests.'
	);
}

export default async function globalSetup(): Promise<void> {
	await waitForOk('API', API_URL);
	await waitForOk('Web app', WEB_URL);
	// Best-effort: clear Mailpit so the (opt-in) verification spec only sees its
	// own mail. Mailpit isn't required for the default suite, so ignore failures.
	try {
		const ctx = await request.newContext();
		await ctx.delete(`${MAILPIT_URL}/api/v1/messages`);
		await ctx.dispose();
	} catch {
		/* Mailpit not running — fine for the default suite. */
	}
}
