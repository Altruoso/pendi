import { expect, test } from '@playwright/test';
import { firstLink, MOCK_PASSWORD, uniqueEmail, waitForEmail } from './helpers';
import * as ob from './onboarding.po';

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
		await page.getByLabel('Password', { exact: true }).fill(MOCK_PASSWORD);
		await page.getByLabel('Confirm password').fill(MOCK_PASSWORD);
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
		await page.getByLabel('Password').fill(MOCK_PASSWORD);
		await page.getByRole('button', { name: 'Log in' }).click();

		// The account is verified but onboarding was never finished (only the
		// account step ran before verification), so the gate routes the user back
		// into onboarding — resuming at the profile step, with the consent captured
		// at sign-up still applying. Completing it lands them on the day view.
		await page.waitForURL('**/onboarding');
		await expect(page.getByText('Step 2 of 5 · About you')).toBeVisible();
		await ob.aboutYouStep(page, { name: 'Verified User', location: 'Lisbon' });
		await ob.clickContinue(page); // skip commitments
		await ob.expectStep(page, 4);
		await ob.clickContinue(page); // skip amenities
		await ob.expectStep(page, 5);
		await ob.finish(page); // → lands on the day view
	});
});
