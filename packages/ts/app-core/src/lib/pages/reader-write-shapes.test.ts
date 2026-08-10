/**
 * The two shapes the reader writes through, checked the way the reader uses
 * them.
 *
 * `reader.svelte` applies these in its SHARED submit functions rather than on
 * its `<form>`s, because the iOS native sheet submits rows with no DOM form in
 * the path — so what is asserted here is what BOTH surfaces get. The adapter
 * cases matter for a second reason: a schema superforms cannot introspect
 * throws at component setup, which `svelte-check` cannot see and which would
 * take the whole reader page down.
 */
import { describe, expect, it } from 'vitest';
import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
import { CreateReaderFolderRequest, SubscribeFeedRequest } from '@pendi/types';

describe('SubscribeFeedRequest, as the reader submits it', () => {
	it('takes a feed address with an optional folder', () => {
		expect(SubscribeFeedRequest.safeParse({ url: 'https://example.com/feed.xml' }).success).toBe(
			true
		);
		expect(
			SubscribeFeedRequest.safeParse({ url: 'https://example.com/feed.xml', folderId: 'f1' })
				.success
		).toBe(true);
	});

	it('refuses what the browser bubble used to catch, and what it did not', () => {
		// `required` caught the empty one. `type="url"` caught neither of the
		// others on every engine, and neither is reachable from the native rows.
		for (const url of ['', '   ', 'example.com/feed.xml', 'not a url']) {
			const parsed = SubscribeFeedRequest.safeParse({ url });
			expect(parsed.success, url).toBe(false);
			expect(parsed.success ? [] : parsed.error.issues[0]?.path).toEqual(['url']);
		}
	});

	it('survives the superforms adapters the web form hands it to', async () => {
		expect(zod4(SubscribeFeedRequest).defaults).toBeTruthy();
		const result = await zod4Client(SubscribeFeedRequest).validate({ url: '' } as never);
		expect(result.success).toBe(false);
	});
});

describe('CreateReaderFolderRequest, as the reader submits it', () => {
	it('trims before it measures, so spaces are not a name', () => {
		expect(CreateReaderFolderRequest.safeParse({ name: '   ' }).success).toBe(false);
		const parsed = CreateReaderFolderRequest.safeParse({ name: '  Fiction  ' });
		expect(parsed.success && parsed.data.name).toBe('Fiction');
	});

	it('refuses an empty name with the code the reader words as "give it a name"', () => {
		const parsed = CreateReaderFolderRequest.safeParse({ name: '' });
		expect(parsed.success ? null : parsed.error.issues[0]?.code).toBe('too_small');
	});

	it('holds one shape for a create and a rename alike', () => {
		const long = 'a'.repeat(81);
		expect(CreateReaderFolderRequest.safeParse({ name: long }).success).toBe(false);
		expect(CreateReaderFolderRequest.safeParse({ name: long.slice(0, 80) }).success).toBe(true);
	});

	it('survives the superforms adapters the web form hands it to', async () => {
		expect(zod4(CreateReaderFolderRequest).defaults).toBeTruthy();
		const result = await zod4Client(CreateReaderFolderRequest).validate({ name: '' } as never);
		expect(result.success).toBe(false);
	});
});
