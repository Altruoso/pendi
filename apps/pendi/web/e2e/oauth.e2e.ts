import { expect, test } from '@playwright/test';
import { expectDayView, getProviders, mintSession, seedProfile } from './helpers';
import * as ob from './onboarding.po';

// Real Google/Discord login can't be driven in CI, so we cover the two parts
// that actually regress: (1) the flow STARTS correctly — the app hands off to
// the provider with the right callback wired — and (2) the `/auth/callback`
// bridge adopts the returned token and routes the user correctly. The provider
// round-trip in between is the provider's job, not ours.

test.describe('social sign-in — startup', () => {
	test('provider buttons reflect server configuration', async ({ page, request }) => {
		const providers = await getProviders(request);
		await page.goto('/login');

		const google = page.getByRole('button', { name: /Google/ });
		const discord = page.getByRole('button', { name: /Discord/ });

		if (providers.google) await expect(google).toBeVisible();
		else await expect(google).toHaveCount(0);

		if (providers.discord) await expect(discord).toBeVisible();
		else await expect(discord).toHaveCount(0);
	});

	test('clicking a social button hands off to the provider with our callback', async ({
		page,
		request
	}) => {
		const providers = await getProviders(request);
		test.skip(
			!providers.discord && !providers.google,
			'no social providers configured on this stack'
		);

		const provider = providers.discord ? 'discord' : 'google';
		const providerHost = provider === 'discord' ? /discord\.com/ : /accounts\.google\.com/;
		const buttonName = provider === 'discord' ? /Discord/ : /Google/;

		// Capture the app-controlled request to Better Auth's social endpoint; its
		// body carries the bridge callbacks that bring the user home after OAuth.
		let socialBody: { callbackURL?: string; newUserCallbackURL?: string } | undefined;
		await page.route('**/api/auth/sign-in/social', async (route) => {
			socialBody = route.request().postDataJSON();
			await route.continue();
		});

		// Intercept the hand-off so the browser never actually leaves for the
		// provider; capture the authorize URL it was about to open.
		let authorizeUrl: string | undefined;
		await page.route(providerHost, async (route) => {
			authorizeUrl = route.request().url();
			await route.fulfill({ status: 200, contentType: 'text/html', body: 'intercepted' });
		});

		await page.goto('/login');
		await page.getByRole('button', { name: buttonName }).click();

		await expect.poll(() => authorizeUrl, { timeout: 15_000 }).toBeTruthy();
		const url = new URL(authorizeUrl as string);
		expect(url.searchParams.get('client_id')).toBeTruthy();
		expect(decodeURIComponent(url.searchParams.get('redirect_uri') ?? '')).toContain(
			`/auth/callback/${provider}`
		);

		// The app's own wiring: callbacks route back through the OAuth bridge to
		// /auth/callback, and a new user is flagged so they land in onboarding.
		expect(socialBody?.callbackURL).toContain('/api/oauth/bridge');
		expect(decodeURIComponent(socialBody?.callbackURL ?? '')).toContain('/auth/callback');
		expect(decodeURIComponent(socialBody?.newUserCallbackURL ?? '')).toContain(
			'/auth/callback?new=1'
		);
	});
});

test.describe('social sign-in — callback bridge', () => {
	test('a new social user is taken into onboarding (already signed in)', async ({
		page,
		request
	}) => {
		const { token } = await mintSession(request, { name: 'Social Newcomer' });

		await page.goto(`/auth/callback?new=1#token=${encodeURIComponent(token)}`);

		await page.waitForURL('**/onboarding');
		// Signed in already → onboarding has no account step for them at all; the
		// wizard opens straight on act 1's first micro-step (one question per
		// screen) with the encouraging first-step label.
		await ob.expectMemberStep(page, 1);
		await ob.expectAct1Question(page, 'What should we call you?');
	});

	test('a returning social user lands on the day view', async ({ page, request }) => {
		const { token } = await mintSession(request);
		// A returning user has already onboarded — seed a profile so the gate lets
		// them into the app rather than routing them (profile-less) to onboarding.
		await seedProfile(request, token);

		await page.goto(`/auth/callback#token=${encodeURIComponent(token)}`);

		await expectDayView(page);
	});

	test('an OAuth error returns to login with a helpful message', async ({ page }) => {
		await page.goto('/auth/callback#error=account_not_linked');

		await page.waitForURL('**/login');
		await expect(page.getByText(/account with that email already exists/i)).toBeVisible();
	});
});

test.describe('social sign-up — onboarding save step', () => {
	// The onboarding save step (now the LAST step) has its OWN social path
	// (account-form.svelte): a consent gate that must pass before any hand-off,
	// separate from /login. This is the exact "oauth doesn't work" surface, so
	// cover it directly — after building the acts, as a real guest would.
	test('is gated on consent, then hands off to the provider', async ({ page, request }) => {
		const providers = await getProviders(request);
		test.skip(
			!providers.discord && !providers.google,
			'no social providers configured on this stack'
		);

		const provider = providers.discord ? 'discord' : 'google';
		const providerHost = provider === 'discord' ? /discord\.com/ : /accounts\.google\.com/;
		const buttonName = provider === 'discord' ? /Sign up with Discord/ : /Sign up with Google/;

		let authorizeUrl: string | undefined;
		await page.route(providerHost, async (route) => {
			authorizeUrl = route.request().url();
			await route.fulfill({ status: 200, contentType: 'text/html', body: 'intercepted' });
		});

		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'OAuth Guest', location: 'Lisbon' });
		await ob.continueToSave(page, 2);

		// Consent unchecked → the button must surface the gate, not hand off.
		await page.getByRole('button', { name: buttonName }).click();
		await expect(page.getByText('You must be 13 or older to use Pendi.')).toBeVisible();
		await ob.expectGuestStep(page, 5);
		expect(authorizeUrl).toBeUndefined();

		// Consent given → hands off with the provider callback wired.
		await page.getByRole('checkbox', { name: /13 or older/ }).check();
		await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
		await page.getByRole('button', { name: buttonName }).click();
		await expect.poll(() => authorizeUrl, { timeout: 15_000 }).toBeTruthy();
		expect(
			decodeURIComponent(new URL(authorizeUrl as string).searchParams.get('redirect_uri') ?? '')
		).toContain(`/auth/callback/${provider}`);
	});
});
