import { expect, test } from '@playwright/test';
import { firstLink, STRONG_PASSWORD, uniqueEmail, waitForEmail, WEB_URL } from './helpers';

// The production sign-up path: when the API runs with email verification on,
// sign-up creates NO session — the user must click the emailed link, then log
// in. Off by default in dev, so this suite is opt-in: run the API with
// REQUIRE_EMAIL_VERIFICATION=true and set E2E_REQUIRE_VERIFICATION=1.
const RUN = process.env.E2E_REQUIRE_VERIFICATION === '1';
const describe = RUN ? test.describe : test.describe.skip;

describe('onboarding — email verification gate', () => {
	test('sign up → verify via emailed link → log in', async ({ page, request }) => {
		const email = uniqueEmail('e2e-verify');

		await page.goto('/onboarding');
		await page.getByLabel('Your name').fill('Verified User');
		await page.getByLabel('Email').fill(email);
		await page.getByLabel('Password', { exact: true }).fill(STRONG_PASSWORD);
		await page.getByLabel('Confirm password').fill(STRONG_PASSWORD);
		await page.getByRole('checkbox', { name: /13 or older/ }).check();
		await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
		await page.getByRole('button', { name: 'Create account & continue' }).click();

		// No session yet — the verify-email gate shows instead of step 2.
		await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();

		const html = await waitForEmail(request, email);
		const link = firstLink(html, /verify-email/);
		expect(link, 'verification link in email').toBeTruthy();
		await page.goto(link as string);

		// After verifying we can log in (web uses bearer tokens, not the cookie).
		await page.goto('/login');
		await page.getByLabel('Email').fill(email);
		await page.getByLabel('Password').fill(STRONG_PASSWORD);
		await page.getByRole('button', { name: 'Log in' }).click();
		await expect(page).toHaveURL(`${WEB_URL}/`);
	});
});
