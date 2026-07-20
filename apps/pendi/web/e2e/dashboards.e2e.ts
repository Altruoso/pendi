import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile, formLogin } from './helpers';

// The adaptive shell chrome end to end: switching between mobile- and
// desktop-type dashboards must swap the bottom nav pill for the sidebar (and
// back) LIVE, survive viewport resizes across the 768/1024 breakpoints, and
// never let a stale per-width pin undo a fresher explicit switch. Regression
// suite for "switching dashboards doesn't switch the nav chrome".

const pill = (page: Page) => page.locator('nav[aria-label="Primary"]');
const sidebar = (page: Page) => page.locator('aside', { hasText: 'Pendi' });

async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'Shell User' });
	await seedProfile(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
}

/** Open the board switcher popover (its trigger is named after the active board). */
async function openSwitcher(page: Page, activeName: string): Promise<void> {
	await page.getByRole('button', { name: activeName, exact: true }).click();
}

test.describe('shell chrome: sidebar ↔ bottom pill', () => {
	test('switching mobile↔desktop boards swaps pill↔sidebar live', async ({ page, request }) => {
		await loginOnboarded(page, request);
		// A fresh account seeds one Home board per device type and activates the
		// one matching the viewport: at desktop width that's the desktop board,
		// so the sidebar is the starting chrome.
		await expect(sidebar(page)).toBeVisible();
		await expect(pill(page)).toHaveCount(0);

		// Switch to the phone board — the pill appears in place.
		await openSwitcher(page, 'Home');
		await page.getByRole('button', { name: 'Home mobile' }).click();
		await expect(pill(page)).toBeVisible();
		await expect(sidebar(page)).toHaveCount(0);

		// And back to the desktop board — the sidebar returns.
		await openSwitcher(page, 'Home');
		await page.getByRole('button', { name: 'Home desktop' }).click();
		await expect(sidebar(page)).toBeVisible();
		await expect(pill(page)).toHaveCount(0);
	});

	test('a desktop board survives the tablet band; the phone floor still wins', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await openSwitcher(page, 'Home');
		await page.getByRole('button', { name: 'desktop', exact: true }).click();
		await expect(sidebar(page)).toBeVisible();

		// 900px sits between the 768 sidebar floor and the 1024 desktop factor:
		// with no tablet board, the nearest wide board keeps the sidebar (this
		// used to fall back to the phone board and the pill).
		await page.setViewportSize({ width: 900, height: 800 });
		await expect(sidebar(page)).toBeVisible();
		await expect(pill(page)).toHaveCount(0);

		// Under 768 the viewport floor always gives the pill.
		await page.setViewportSize({ width: 500, height: 800 });
		await expect(pill(page)).toBeVisible();
		await expect(sidebar(page)).toHaveCount(0);

		// Back to full width: the desktop pin brings the sidebar straight back.
		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(sidebar(page)).toBeVisible();
	});

	test('a fresh explicit pick beats a stale pin across breakpoints', async ({ page, request }) => {
		await loginOnboarded(page, request);
		// Fresh at desktop width: the seeded desktop Home board is active. Pick
		// the phone board here — an explicit desktop-width pin on the phone board.
		await expect(sidebar(page)).toBeVisible();
		await openSwitcher(page, 'Home');
		await page.getByRole('button', { name: 'Home mobile' }).click();
		await expect(pill(page)).toBeVisible();

		// In the tablet band, explicitly pick the desktop board again (newest pick).
		await page.setViewportSize({ width: 900, height: 800 });
		await openSwitcher(page, 'Home');
		await page.getByRole('button', { name: 'Home desktop' }).click();
		await expect(sidebar(page)).toBeVisible();

		// Maximizing used to snap back to the stale desktop-width pin (phone board,
		// pill); the fresher pick must survive the crossing.
		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(sidebar(page)).toBeVisible();
		await expect(pill(page)).toHaveCount(0);
	});
});
