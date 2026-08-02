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

	// The section is titled "Breaks" now (it was "Essentials"), and the toggle
	// inside it changed with it — renaming the selector alone was not enough.
	//
	// The old inline "I skip this meal" checkbox is gone. Each seeded meal now
	// carries a switch labelled "Schedule <meal>", and its sense is INVERTED:
	// checked means the meal gets placed, so skipping one is turning it OFF
	// (`breaks-fields.svelte`: `checked={b.skip !== true}`, `setSkip(i, !v)`).
	// Asserting `toBeChecked()` after a skip would now assert the opposite of
	// what the test is named for.
	test('a Breaks toggle autosaves and survives a reload', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/life?tab=you');
		await page.getByRole('button', { name: 'Breaks' }).click();

		// Lunch is seeded by DEFAULT_BREAKS, and seeded meals start scheduled.
		const scheduleLunch = page.getByLabel('Schedule Lunch');
		await expect(scheduleLunch).toBeChecked();
		await scheduleLunch.click();
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

		await page.reload();
		await page.getByRole('button', { name: 'Breaks' }).click();
		await expect(page.getByLabel('Schedule Lunch')).not.toBeChecked();
	});
});
