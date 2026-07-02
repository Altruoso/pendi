import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile } from './helpers';

// The Projects surface end to end against the real stack (docs/PROJECTS.md):
// create a project through the manual form, decompose it into steps with a
// dependency, log reality, and watch the deterministic schedule react — all
// with zero AI keys, which is exactly the floor the feature guarantees. The
// selectors are roles/labels on purpose; the suite doubles as an a11y check.

async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'Project User' });
	await seedProfile(request, token);
	await page.goto('/login');
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password').fill(MOCK_PASSWORD);
	await page.getByRole('button', { name: 'Log in' }).click();
	await expectDayView(page);
}

test.describe('projects: the deterministic floor, through the manual forms', () => {
	test('renders ready for a signed-in user, never the guest wall', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await expect(page).toHaveURL(/\/projects$/);
		await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Log in' })).toHaveCount(0);
		// A fresh account sees the warm invitation, not a bare shell.
		await expect(page.getByText("Something you're building")).toBeVisible();
	});

	test('create → decompose → depend → log: the schedule reacts', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');

		// Create the project through the form (the same fields create_project takes).
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('Ship the zine');
		await page.getByRole('button', { name: 'Create project' }).click();

		// The new project opens expanded, with the empty-schedule invitation.
		await expect(page.getByText('Ship the zine')).toBeVisible();
		await expect(page.getByText('Add a step or two and the schedule appears.')).toBeVisible();

		// First step: 2h of writing.
		await page.getByRole('button', { name: 'Add step' }).click();
		await page.getByLabel('The step').fill('Write the eight pages');
		await page.getByLabel('Likely effort (minutes)').fill('120');
		await page.getByRole('button', { name: 'Add step', exact: true }).last().click();
		await expect(page.getByText('Write the eight pages')).toBeVisible();
		await expect(page.getByText('up next')).toBeVisible();

		// Second step waits on the first — the dependency chip names it.
		await page.getByRole('button', { name: 'Add step' }).first().click();
		await page.getByLabel('The step').fill('Print and bind');
		await page.getByLabel('Likely effort (minutes)').fill('60');
		await page.getByRole('button', { name: 'Write the eight pages', exact: true }).click();
		await page.getByRole('button', { name: 'Add step', exact: true }).last().click();
		await expect(page.getByText('Print and bind')).toBeVisible();
		await expect(page.getByText('waits on Write the eight pages')).toBeVisible();

		// The schedule appeared: a projected finish and a health chip, calmly.
		await expect(page.getByText(/Finishes ≈/)).toBeVisible();
		await expect(page.getByText('On track')).toBeVisible();

		// Reality: finish the writing; the second step unblocks and leads.
		await page.getByLabel('Mark Write the eight pages done').click();
		await expect(page.getByText('waits on Write the eight pages')).toHaveCount(0);

		// Log time on the survivor through the popover (one-tap reality).
		await page.getByLabel('Log time on Print and bind').click();
		await page.getByRole('button', { name: '+30m' }).click();
		await expect(page.getByText('1 of 2 steps')).toBeVisible();
	});

	test('delete confirms through a dialog, never silently', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('A passing thought');
		await page.getByRole('button', { name: 'Create project' }).click();
		await expect(page.getByText('A passing thought')).toBeVisible();

		await page.getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByText('Delete "A passing thought"?')).toBeVisible();
		await page.getByRole('button', { name: 'Keep it' }).click();
		// The dialog animates out; wait for it to be gone so the page's Delete
		// button is the only one left (CI machines lose this race).
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(page.getByText('A passing thought')).toBeVisible();

		await page.getByRole('button', { name: 'Delete' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByText('A passing thought')).toHaveCount(0);
	});
});

test.describe('the focus settings page persists dials', () => {
	test('a dial picked in How you focus survives a reload', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/settings/focus');
		await expect(page.getByRole('heading', { name: 'How you focus', exact: true })).toBeVisible();

		// Pick a side; the quiet autosave persists it.
		await page.getByRole('button', { name: 'Starting is the hard part' }).click();
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

		await page.reload();
		await expect(page.getByRole('button', { name: 'Starting is the hard part' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);

		// Tap again to clear — unset must mean exactly the usual planning.
		await page.getByRole('button', { name: 'Starting is the hard part' }).click();
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
		await page.reload();
		await expect(page.getByRole('button', { name: 'Starting is the hard part' })).toHaveAttribute(
			'aria-pressed',
			'false'
		);
	});
});
