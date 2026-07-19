import { expect, test } from '@playwright/test';
import { expectDayView, firstLink, MOCK_PASSWORD, uniqueEmail, waitForEmail } from './helpers';
import * as ob from './onboarding.po';

// The production sign-up path: when the API runs with email verification on,
// creating the account (the save step, at the END of the build-first flow)
// yields NO session — the user must click the emailed link, then log in. The
// on-device draft keeps everything they built, so the return resumes at the
// end, never re-asking. Off by default in dev, so this suite is opt-in: run the
// API with REQUIRE_EMAIL_VERIFICATION=true and set E2E_REQUIRE_VERIFICATION=1.
const RUN = process.env.E2E_REQUIRE_VERIFICATION === '1';
const describe = RUN ? test.describe : test.describe.skip;

describe('onboarding — email verification gate', () => {
	test('build → save → verify via emailed link → log in resumes at the end', async ({
		page,
		request
	}) => {
		const email = uniqueEmail('e2e-verify');

		// Build first: the acts complete before any email/password is asked for.
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Verified User', location: 'Lisbon' });
		await ob.continueToSave(page, 2);
		await ob.saveStep(page, { email, password: MOCK_PASSWORD });

		// No session yet — the verify-email gate shows instead of the app.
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

		// The account exists but onboarding never finished (only the save step ran
		// before verification), so the gate routes back into onboarding — which
		// restores the on-device draft and, since everything was already built,
		// runs the post-setup trial slot (shown on billing-ON stacks, self-skipped
		// otherwise; passPostSetupTrial handles both) and finishes the save ON ITS OWN under the "Setting up
		// your account" beat. No re-asked questions, no timeline parking.
		await page.waitForURL('**/onboarding');
		await ob.passPostSetupTrial(page);
		await expectDayView(page);
	});
});
