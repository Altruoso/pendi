import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { MOCK_PASSWORD, expectDayView, formLogin, mintSession, seedProfile } from './helpers';

// The Reader's article view once carried its own copy of the article modal,
// separate from the shared FeedArticleSheet the "This day" digest and the
// journal open. The copy drifted: it never grew the hero-image branch, so any
// feed that ships its picture ONLY as media:thumbnail / og:image (never inside
// the body HTML — the common WordPress/news shape) read in the Reader with no
// image at all. Both surfaces are one component now; this pins that.
//
// The feed is stubbed at the network edge rather than subscribed for real: the
// regression is about which image the modal renders, so the test must control
// exactly where the image lives (preview-only vs. embedded in the body) and owe
// nothing to a live publisher's markup.

const FEED_ID = 'feed-hero-test';
const HERO_URL = 'https://images.example.test/hero-wide.jpg';
const IN_BODY_URL = 'https://images.example.test/in-body.jpg';

async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'Reader User' });
	await seedProfile(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
}

/** Serve one synthetic subscription + one item, so the rendered article is
 *  entirely ours. `content` decides whether the body already embeds the image. */
async function stubFeed(page: Page, item: { content: string; imageUrl?: string }): Promise<void> {
	await page.route('**/api/feeds/reader', (route) =>
		route.fulfill({
			json: {
				folders: [],
				subs: [
					{
						feed: { id: FEED_ID, url: 'https://example.test/feed.xml', title: 'Hero Times' },
						addedAt: new Date().toISOString()
					}
				]
			}
		})
	);
	await page.route('**/api/feeds/items*', (route) =>
		route.fulfill({
			json: [
				{
					feedId: FEED_ID,
					feedTitle: 'Hero Times',
					guid: 'hero-item-1',
					title: 'A story with a picture',
					link: 'https://example.test/story',
					summary: 'Summary text.',
					content: item.content,
					imageUrl: item.imageUrl,
					publishedAt: new Date().toISOString(),
					read: false
				}
			]
		})
	);
	// The images themselves never leave the test: a real 1x1 PNG keeps `onerror`
	// (which hides broken images) from firing and masking a genuine pass.
	await page.route('https://images.example.test/**', (route) =>
		route.fulfill({
			contentType: 'image/png',
			body: Buffer.from(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
				'base64'
			)
		})
	);
}

/** Open the item from the list and hand back the article modal — every image
 *  assertion is scoped to it, since the list renders its own thumbnail. */
async function openTheArticle(page: Page): Promise<Locator> {
	await page.goto('/reader');
	await page.getByRole('button', { name: /A story with a picture/ }).click();
	const dialog = page.getByRole('dialog').filter({ hasText: 'A story with a picture' });
	await expect(dialog).toBeVisible();
	return dialog;
}

test.describe('the reader article view', () => {
	test('shows the preview image feeds carry outside the body', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await stubFeed(page, {
			content: '<p>The body is all text — the picture rides on media:thumbnail only.</p>',
			imageUrl: HERO_URL
		});
		const dialog = await openTheArticle(page);

		await expect(dialog.locator(`img[src="${HERO_URL}"]`)).toBeVisible();
	});

	test('does not double up an image the body already embeds', async ({ page, request }) => {
		await loginOnboarded(page, request);
		// The og:image and the body's first <img> are the same asset off a CDN —
		// differing only by resize query params, which `sameImage` looks through.
		await stubFeed(page, {
			content: `<p>Lead art, then words.</p><img src="${IN_BODY_URL}?w=1200" alt="" /><p>More words.</p>`,
			imageUrl: IN_BODY_URL
		});
		const dialog = await openTheArticle(page);

		// Exactly one copy: the body's. A hero on top of it would make two.
		await expect(dialog.locator('img[src^="https://images.example.test/in-body.jpg"]')).toHaveCount(
			1
		);
	});
});
