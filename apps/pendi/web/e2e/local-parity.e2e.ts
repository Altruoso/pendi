import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile, formLogin } from './helpers';

// Guard suite for the on-device parity work. Bringing the single-user pages to
// local mode meant swapping their `!auth.isLoggedIn` gate for a shared
// `isLoggedInOrLocal()` helper. That must NOT change the hosted experience: a
// signed-in web user has to keep reaching every page's ready view, never the
// guest "Log in" wall. Each test logs in a real, onboarded account and asserts
// the page rendered its ready state (and no login wall) — so a regression in the
// gate refactor fails here rather than shipping.
//
// The login wall is the same on every page: a shadcn `<Button href="/login">Log
// in</Button>` (an <a role=link>). On a genuinely signed-in page it never
// appears, so its absence is the uniform integrity check; a page-specific ready
// heading is the positive one where the copy is unambiguous.

/** Sign in a fresh, onboarded account through the email/password form and land
 *  on the day view — the same path a returning hosted user takes. */
async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'Parity User' });
	await seedProfile(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
}

/** No page reached while signed in may show the guest login wall. */
async function expectNoLoginWall(page: Page): Promise<void> {
	await expect(page.getByRole('link', { name: 'Log in' })).toHaveCount(0);
}

test.describe('signed-in web users still reach every single-user page', () => {
	test('the plate (/todos) renders ready, not the guest wall', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/todos');
		await expect(page).toHaveURL(/\/todos$/);
		await expect(page.getByRole('heading', { name: 'To-dos' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Your plate' })).toHaveCount(0);
		await expectNoLoginWall(page);
	});

	test('the Life hub (/life) renders ready, defaulting to the Pendi chat sub-tab', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/life');
		await expect(page).toHaveURL(/\/life$/);
		await expect(page.getByRole('heading', { name: 'Life', exact: true })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Your life' })).toHaveCount(0);
		// The AI chat is the default surface now — its tab is selected on load.
		await expect(page.getByRole('tab', { name: 'Pendi' })).toHaveAttribute('data-state', 'active');
		await expectNoLoginWall(page);
	});

	test('settings (/settings) renders ready, not the guest wall', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/settings');
		await expect(page).toHaveURL(/\/settings$/);
		// The ready settings hub lists its sections; the guest wall does not.
		await expect(page.getByText('Personal details')).toBeVisible();
		await expectNoLoginWall(page);
	});

	test('the old /social/pendi route redirects into the Life tab, not the guest wall', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/social/pendi');
		// The AI chat moved into Life; the legacy route is an instant redirect.
		await expect(page).toHaveURL(/\/life$/);
		await expect(page.getByRole('tab', { name: 'Pendi' })).toHaveAttribute('data-state', 'active');
		await expectNoLoginWall(page);
	});

	test('projects (/projects) renders ready, not the guest wall', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await expect(page).toHaveURL(/\/projects$/);
		await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
		await expectNoLoginWall(page);
	});

	test('the reader (/reader) renders ready, not the guest wall', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/reader');
		await expect(page).toHaveURL(/\/reader$/);
		await expect(page.getByRole('heading', { name: 'Reader', exact: true }).first()).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Your reader' })).toHaveCount(0);
		await expectNoLoginWall(page);
	});
});

// Every settings subpage was reworked to be local-mode-aware (server-only bits
// gated behind runtime.mode()==='on-device', which is always false on web). That
// must NOT break the hosted experience, and this suite pins the one invariant
// that outlives any particular rework: each subpage renders its own heading for a
// signed-in web user, never crashes, never falls back to the login wall.
//
// Deliberately blind to HOW a page gets there. About, for instance, once branched
// on the mode before reading its support config and now just asks the api in
// every mode, because the on-device adapter answers with an empty config; the
// assertions below did not move. A test that named the guard would have to be
// rewritten by the very change it exists to catch. Health is native-only (the hub
// hides it on web), so it's excluded here.
test.describe('signed-in web users reach every settings subpage', () => {
	const SUBPAGES: { path: string; heading: string }[] = [
		{ path: '/settings/profile', heading: 'Personal details' },
		// Essentials + How you focus moved out of Settings into Life > You.
		{ path: '/settings/appearance', heading: 'Appearance & accessibility' },
		{ path: '/settings/notifications', heading: 'Notifications' },
		{ path: '/settings/library', heading: 'Library' },
		{ path: '/settings/advanced', heading: 'Advanced' },
		{ path: '/settings/about', heading: 'About Pendi' },
		{ path: '/settings/account', heading: 'Account' }
	];

	for (const { path, heading } of SUBPAGES) {
		test(`${path} renders ready, not the guest wall`, async ({ page, request }) => {
			await loginOnboarded(page, request);
			await page.goto(path);
			await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, '\\/')}$`));
			await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
			await expectNoLoginWall(page);
		});
	}
});
