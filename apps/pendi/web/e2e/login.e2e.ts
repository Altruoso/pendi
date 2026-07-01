import { expect, test } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile } from './helpers';

test.describe('login — email + password', () => {
	test('an existing user can log in and reach the day view', async ({ page, request }) => {
		const { token, email } = await mintSession(request, { name: 'Returning User' });
		// An existing user has already onboarded — give them a profile so the
		// onboarding gate lets them into the app instead of routing them back.
		await seedProfile(request, token);

		await page.goto('/login');
		await page.getByLabel('Email').fill(email);
		await page.getByLabel('Password').fill(MOCK_PASSWORD);
		await page.getByRole('button', { name: 'Log in' }).click();

		await expectDayView(page);
	});

	test('a wrong password shows an error and stays on /login', async ({ page, request }) => {
		const { email } = await mintSession(request);

		await page.goto('/login');
		await page.getByLabel('Email').fill(email);
		await page.getByLabel('Password').fill('not-the-password');
		await page.getByRole('button', { name: 'Log in' }).click();

		await expect(page.getByText(/don.t match/i)).toBeVisible();
		await expect(page).toHaveURL(/\/login$/);
	});

	test('a logged-out visit to the root redirects to the login page', async ({ page }) => {
		// The login screen IS the root when signed out — no marketing landing, no
		// "Get started" that could quietly start a local profile.
		await page.goto('/');
		await expect(page).toHaveURL(/\/login(\?|\/|$)/);
		await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
	});
});
