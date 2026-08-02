import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile, formLogin } from './helpers';

// The Life page collapsed from four sub-tabs to three (Pendi · You · Reflect):
// "My life" + "Cultivate" + the new "You" content merged into one grouped
// accordion. Reflect stays the sole metrics surface. Selectors are roles/labels
// so the suite doubles as an a11y check.

async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'You Tab User' });
	await seedProfile(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
}

test.describe('Life > You — the merged three-tab surface', () => {
	test('shows three tabs and the grouped You accordion', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/life');

		// Exactly three sub-tabs; the old My life / Cultivate triggers are gone.
		await expect(page.getByRole('tab', { name: 'Pendi', exact: true })).toBeVisible();
		await expect(page.getByRole('tab', { name: 'You', exact: true })).toBeVisible();
		await expect(page.getByRole('tab', { name: 'Reflect', exact: true })).toBeVisible();
		await expect(page.getByRole('tab', { name: 'My Life' })).toHaveCount(0);
		await expect(page.getByRole('tab', { name: 'Cultivate' })).toHaveCount(0);

		await page.getByRole('tab', { name: 'You', exact: true }).click();
		// The group labels and the four "You" sections (collapsed section triggers).
		await expect(page.getByText('Your world', { exact: true })).toBeVisible();
		await expect(page.getByText('Cultivate', { exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'About you' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'How you focus' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Breaks' })).toBeVisible();
		await expect(page.getByRole('button', { name: "Pendi's read on you" })).toBeVisible();
	});

	test('old ?tab=mylife / ?tab=tending deep links land on You', async ({ page, request }) => {
		await loginOnboarded(page, request);
		// The You content (its "Your world" group label) proves normalization.
		await page.goto('/life?tab=mylife');
		await expect(page.getByText('Your world', { exact: true })).toBeVisible();
		await page.goto('/life?tab=tending');
		await expect(page.getByText('Your world', { exact: true })).toBeVisible();
	});

	// The section is titled "Breaks" now (it was "Essentials"); the toggle inside
	// it is unchanged. Renamed here rather than in the test name alone, because a
	// name that says Essentials and a selector that says Breaks is how the next
	// rename goes unnoticed.
	test('a Breaks toggle autosaves and survives a reload', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/life?tab=you');
		await page.getByRole('button', { name: 'Breaks' }).click();

		const skip = page.getByLabel('I skip this meal').first();
		await skip.click();
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

		await page.reload();
		await page.getByRole('button', { name: 'Breaks' }).click();
		await expect(page.getByLabel('I skip this meal').first()).toBeChecked();
	});
});
