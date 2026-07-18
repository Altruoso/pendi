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

	test('a logged-out visit to the root lands on the product demo', async ({ page }) => {
		// The demo IS the front door when signed out: the app shown in a phone
		// frame, "Get started" walking into the build-first onboarding, and the
		// login link one tap away for returning people.
		await page.goto('/');
		await expect(page).toHaveURL(/\/welcome(\?|\/|$)/);
		await expect(page.getByRole('link', { name: /Get started/ })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible();
		// ALL FIVE demo scenes exist (their dots carry the scene names): the
		// engine day actually generated — a schema-refused demo profile once
		// silently dropped the flagship scene, and this pins each from ever
		// regressing. Take control via a dot FIRST (that stops the 6.5s
		// auto-advance for good), so the headline assertions can't race it.
		await expect(page.getByRole('button', { name: 'Your day' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Your library' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Your playlist' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Your people' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Make it yours' })).toBeVisible();
		await page.getByRole('button', { name: 'Your day' }).click();
		await expect(page.getByRole('heading', { name: 'Become the best you.' })).toBeVisible();
		await page.getByRole('button', { name: 'Your people' }).click();
		await expect(page.getByRole('heading', { name: 'Stay connected' })).toBeVisible();
	});
});
