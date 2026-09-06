import { expect, type APIRequestContext, type Page } from '@playwright/test';

// Endpoints — overridable so the same suite runs against a local compose stack
// or a CI stack on different hosts/ports.
export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3000/api';
export const WEB_URL = process.env.E2E_WEB_URL ?? 'http://localhost:5173';
export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8025';

// A throwaway placeholder for these test accounts — NOT a real credential.
// Meets the SignupRequest rule (>= 8 chars).
export const MOCK_PASSWORD = 'mock-password-1234';

/** A fresh, collision-proof email so tests never clash in a shared database. */
export function uniqueEmail(prefix = 'e2e'): string {
	const rand = Math.random().toString(36).slice(2, 8);
	return `${prefix}-${Date.now()}-${rand}@pendi.test`;
}

export interface AuthProviders {
	discord: boolean;
	google: boolean;
}

/** Which social providers the API has configured (drives button visibility). */
export async function getProviders(ctx: APIRequestContext): Promise<AuthProviders> {
	try {
		const res = await ctx.get(`${API_URL}/oauth/providers`);
		if (!res.ok()) return { discord: false, google: false };
		const data = (await res.json()) as Partial<AuthProviders>;
		return { discord: !!data.discord, google: !!data.google };
	} catch {
		return { discord: false, google: false };
	}
}

export interface MintedSession {
	/** Bearer token (the `set-auth-token` value) — what the OAuth bridge hands the app. */
	token: string;
	user: { id: string; email: string; name: string };
	email: string;
	password: string;
}

interface SignUpBody {
	token?: string;
	user: { id: string; email: string; name: string };
}

/**
 * Create a real account through Better Auth and return a usable bearer token —
 * the same kind the OAuth bridge produces. Lets us drive the `/auth/callback`
 * token-adoption path and seed "existing user" scenarios without a real OAuth
 * round-trip. Better Auth requires a trusted `Origin`; in dev it trusts the web
 * origin. (Email verification is off in dev, so sign-up yields a live session.)
 */
export async function mintSession(
	ctx: APIRequestContext,
	opts: { name?: string; email?: string; password?: string } = {}
): Promise<MintedSession> {
	const email = opts.email ?? uniqueEmail('e2e-mint');
	const password = opts.password ?? MOCK_PASSWORD;
	const name = opts.name ?? 'E2E User';
	const res = await ctx.post(`${API_URL}/auth/sign-up/email`, {
		headers: { 'Content-Type': 'application/json', Origin: WEB_URL },
		data: { name, email, password }
	});
	if (!res.ok()) {
		throw new Error(`sign-up failed: HTTP ${res.status()} — ${await res.text()}`);
	}
	const token = res.headers()['set-auth-token'];
	if (!token) throw new Error('sign-up succeeded but no set-auth-token header was returned');
	const body = (await res.json()) as SignUpBody;
	return { token, user: body.user, email, password };
}

/**
 * Log in through the real form, resiliently: under full-suite parallelism the
 * burst of sign-ups + sign-ins can race (auth throttling / a not-yet-settled
 * credential write), surfacing as a spurious "Invalid password". One quiet
 * retry after a short breath heals it without hiding real auth breakage.
 */
export async function formLogin(page: Page, email: string, password: string): Promise<void> {
	for (let attempt = 0; attempt < 2; attempt++) {
		if (!page.url().includes('/login')) await page.goto('/login');
		await page.getByLabel('Email').fill(email);
		await page.getByLabel('Password').fill(password);
		await page.getByRole('button', { name: 'Log in' }).click();
		try {
			await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 8000 });
			return;
		} catch {
			if (attempt === 1) throw new Error('login did not leave /login after two attempts');
			await page.waitForTimeout(1500);
		}
	}
}

/**
 * Seed a minimal saved profile (with consent) for a bearer token, making the
 * account a genuinely onboarded "returning" user. The layout gate routes any
 * signed-in account WITHOUT a profile to onboarding, so scenarios that expect to
 * land in the app must seed one first.
 */
export async function seedProfile(ctx: APIRequestContext, token: string): Promise<void> {
	const res = await ctx.post(`${API_URL}/profile`, {
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
		data: {
			name: 'E2E User',
			dob: '1995-05-15',
			age: 30,
			sex: 'prefer_not_to_say',
			wake: '07:00',
			sleep: '23:00',
			location: { label: 'Lisbon' },
			consent: {
				acceptedAt: new Date().toISOString(),
				privacyVersion: '2026-06-19',
				termsVersion: '2026-06-19'
			}
		}
	});
	if (!res.ok()) {
		throw new Error(`seedProfile failed: HTTP ${res.status()} — ${await res.text()}`);
	}
}

interface MailpitSummary {
	messages: { ID: string; To: { Address: string }[]; Subject: string }[];
}
interface MailpitMessage {
	HTML: string;
	Text: string;
}

/** Wait for the most recent Mailpit message addressed to `to` and return its HTML. */
export async function waitForEmail(
	ctx: APIRequestContext,
	to: string,
	timeoutMs = 15_000
): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const list = await ctx.get(`${MAILPIT_URL}/api/v1/messages?limit=50`);
		if (list.ok()) {
			const { messages } = (await list.json()) as MailpitSummary;
			const match = messages.find((m) =>
				m.To.some((t) => t.Address.toLowerCase() === to.toLowerCase())
			);
			if (match) {
				const full = await ctx.get(`${MAILPIT_URL}/api/v1/message/${match.ID}`);
				const body = (await full.json()) as MailpitMessage;
				return body.HTML || body.Text;
			}
		}
		await new Promise((r) => setTimeout(r, 500));
	}
	throw new Error(`no email for ${to} within ${timeoutMs}ms`);
}

/** First URL in an HTML body whose href matches `pattern`. */
export function firstLink(html: string, pattern: RegExp): string | null {
	const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
	return hrefs.find((h) => pattern.test(h)) ?? null;
}

/**
 * Assert we're on the SIGNED-IN day view. Logged out, `/` redirects to the
 * /welcome demo, so a silently-failed session fails the URL check below rather
 * than lingering on a landing. With `{ ready: true }`, also assert the saved
 * profile loaded into a built plan (the "Your day" cell is ready-only).
 */
export async function expectDayView(page: Page, opts: { ready?: boolean } = {}): Promise<void> {
	await expect(page).toHaveURL(`${WEB_URL}/`);
	// The day-navigation header renders for every authenticated day state.
	await expect(page.getByRole('button', { name: 'Previous day' })).toBeVisible();
	if (opts.ready) {
		// The donut draws off `dayModel`, which is null unless the view is READY and
		// the plan carries a balance — so it is the one thing that cannot also
		// render over the no-profile empty state or a day still being shaped.
		// Timeline Today only (its `lg` rail); a board test wants `useBoardToday`.
		await expect(
			page.getByRole('img', { name: /How this day's 24 hours are shaped/ })
		).toBeVisible();
	}
}

/**
 * Render Today as the widget BOARD rather than the timeline.
 *
 * Today opens on the day itself and the board is the opt-in (#208), so a test
 * about the board has to ask for it. `addInitScript` and not `page.evaluate`:
 * `app.html`'s boot script reads this before the app mounts, so writing it after
 * a load is one reload too late. Merged rather than replaced, so it does not
 * quietly reset every other pref on each navigation.
 */
export async function useBoardToday(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const KEY = 'pendi_prefs';
		let stored: Record<string, unknown> = {};
		try {
			stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
		} catch {
			/* malformed prefs — the app drops them too */
		}
		localStorage.setItem(KEY, JSON.stringify({ ...stored, todayView: 'advanced' }));
	});
}
