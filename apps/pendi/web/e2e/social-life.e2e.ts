import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile, formLogin } from './helpers';

// Guards the Chat→Social rename and the AI chat's move into the Life tab. The
// Pendi companion is no longer a pinned conversation in the messaging tab; it
// is the Life page's default sub-tab, and the old /social/pendi route redirects
// there. The messaging tab is now people-only, labelled "Social".
//
// Note: the e2e stack has no server LLM key, so the embedded chat renders its
// "unavailable" state (no composer). These tests therefore assert the routing
// and tab structure — the composer prefill itself is covered by manual/BYOK
// verification, where a key makes the textarea render.

async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'Social User' });
	await seedProfile(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
}

test.describe('Chat is now Social, and Pendi lives in the Life tab', () => {
	test('the messaging tab is named Social, with no Chat label anywhere', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		// The primary nav names it "Social"; the old "Chat" label is gone. The
		// pill's tabs are buttons (PillTabs); the desktop sidebar keeps links —
		// cover both roles so the guard holds under either chrome.
		await expect(
			page
				.getByRole('button', { name: 'Social' })
				.or(page.getByRole('link', { name: 'Social' }))
				.first()
		).toBeVisible();
		await expect(page.getByRole('link', { name: 'Chat', exact: true })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Chat', exact: true })).toHaveCount(0);
	});

	test('the primary nav orders the tabs Today, then Life, then Social', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		// Force the bottom pill: under the 768 viewport floor AppShell always shows
		// the pill (its own nav[aria-label="Primary"]) rather than the desktop
		// sidebar. This locks the source-of-truth `tabs` array in nav-pill.svelte,
		// which also drives the native iOS liquid-glass tab bar.
		await page.setViewportSize({ width: 500, height: 800 });
		const pill = page.locator('nav[aria-label="Primary"]');
		await expect(pill).toBeVisible();
		// The tab buttons (PillTabs items) carry aria-label={label} in DOM order;
		// the trailing account avatar is filtered out. Life sits second (next to
		// Home), Social third.
		const labels = await pill
			.getByRole('button')
			.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
		const tabs = labels.filter((l) => l === 'Today' || l === 'Life' || l === 'Social');
		expect(tabs).toEqual(['Today', 'Life', 'Social']);
	});

	test('the Social list shows the people header and no pinned Pendi row', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/social');
		await expect(page).toHaveURL(/\/social$/);
		await expect(page.getByRole('heading', { name: 'Social' })).toBeVisible();
		// The AI companion is no longer a conversation in this list.
		await expect(page.getByRole('link', { name: /Pendi/ })).toHaveCount(0);
	});

	test('Life opens on the Pendi chat, with the manual tabs alongside it', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/life');
		await expect(page.getByRole('tab', { name: 'Pendi' })).toHaveAttribute('data-state', 'active');
		// The manual surfaces are still there as sibling tabs (You merges the old
		// My life + Cultivate; Reflect stays the metrics lens).
		await expect(page.getByRole('tab', { name: 'You', exact: true })).toBeVisible();
		await expect(page.getByRole('tab', { name: 'Reflect', exact: true })).toBeVisible();
	});

	test('a ?tab= deep link opens the manual surface, not the chat', async ({ page, request }) => {
		await loginOnboarded(page, request);
		// Legacy ?tab=mylife normalizes onto the merged You tab.
		await page.goto('/life?tab=mylife');
		await expect(page.getByRole('tab', { name: 'You', exact: true })).toHaveAttribute(
			'data-state',
			'active'
		);
		await expect(page.getByRole('tab', { name: 'Pendi' })).toHaveAttribute(
			'data-state',
			'inactive'
		);
	});

	test('the legacy /social/pendi link redirects into Life and consumes its draft', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/social/pendi?draft=hello%20world');
		// Redirect → Life; the reactive draft effect consumes the param (so it is
		// pre-filled, not auto-sent) and rewrites the URL clean.
		await expect(page).toHaveURL(/\/life$/);
		await expect(page.getByRole('tab', { name: 'Pendi' })).toHaveAttribute('data-state', 'active');
	});
});
