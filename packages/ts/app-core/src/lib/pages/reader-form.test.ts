/**
 * The reader's two write shapes, and the thing that was wrong with them after
 * the parse moved into the shared submits: the SENTENCE was not shared.
 *
 * A web user typing "example" got zod's "Invalid URL" under the field, because
 * the superform validated the wire schema directly, while an iOS user making the
 * identical mistake got Pendi's written answer in a toast, because the shared
 * submit worded it by hand. Both now come from `reader-form.ts`, and these cases
 * assert the two paths are word for word the same.
 */
import { describe, expect, it } from 'vitest';
import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
import { CreateReaderFolderRequest } from '@pendi/types';
import { tooLong } from '../form-copy.js';
import { FolderForm, folderRequestOf, SubscribeForm, subscribeRequestOf } from './reader-form.js';

const ADDRESS = 'Pendi needs a full web address, like https://example.com/feed.xml.';

describe('subscribeRequestOf', () => {
	it('takes a feed address, with or without a folder', () => {
		expect(subscribeRequestOf({ url: 'https://example.com/feed.xml' })).toEqual({
			ok: true,
			request: { url: 'https://example.com/feed.xml' }
		});
		expect(subscribeRequestOf({ url: '  https://example.com/feed.xml  ', folderId: 'f1' })).toEqual(
			{ ok: true, request: { url: 'https://example.com/feed.xml', folderId: 'f1' } }
		);
	});

	it('reads an empty folder choice as no folder rather than a folder called ""', () => {
		expect(subscribeRequestOf({ url: 'https://example.com/feed.xml', folderId: '' })).toEqual({
			ok: true,
			request: { url: 'https://example.com/feed.xml' }
		});
	});

	it('says what a feed address looks like, for every way of getting it wrong', () => {
		for (const url of ['', '   ', 'example', 'example.com/feed.xml', 'not a url']) {
			const checked = subscribeRequestOf({ url });
			expect(checked.ok, url).toBe(false);
			expect(checked.ok ? [] : checked.issues, url).toEqual([{ path: ['url'], message: ADDRESS }]);
		}
	});
});

describe('the add-feed form the web renders', () => {
	it('puts the SAME sentence under the field that the shared submit toasts', async () => {
		// This is the whole finding: one mistake, one answer, whichever surface
		// caught it. Before, this was "Invalid URL" on the left and the sentence on
		// the right.
		const web = await zod4Client(SubscribeForm).validate({ url: 'example' } as never);
		expect(web.success).toBe(false);
		expect(web.success ? [] : web.issues.map((i) => i.message)).toEqual([ADDRESS]);

		const shared = subscribeRequestOf({ url: 'example' });
		expect(shared.ok ? [] : shared.issues.map((i) => i.message)).toEqual([ADDRESS]);
	});

	it('addresses it to the url field, so it renders under the input', async () => {
		const web = await zod4Client(SubscribeForm).validate({ url: '' } as never);
		expect(web.success ? [] : web.issues.map((i) => i.path?.join('.'))).toEqual(['url']);
	});

	// A schema carrying a check has to survive superforms' JSON-Schema
	// introspection, and that failure is a THROW at component setup — invisible
	// to `svelte-check`, and it takes the whole reader page with it.
	it('survives the superforms adapters the page hands it to', () => {
		expect(zod4(SubscribeForm).defaults).toMatchObject({ url: '' });
	});

	it('lets a good address through', async () => {
		const web = await zod4Client(SubscribeForm).validate({
			url: 'https://example.com/feed.xml'
		} as never);
		expect(web.success).toBe(true);
	});
});

describe('folderRequestOf', () => {
	it('trims before it measures, so spaces are not a name', () => {
		expect(folderRequestOf({ name: '  Fiction  ' })).toEqual({
			ok: true,
			request: { name: 'Fiction' }
		});
	});

	it('asks for a name rather than counting characters', () => {
		for (const name of ['', '   ']) {
			const checked = folderRequestOf({ name });
			expect(checked.ok ? [] : checked.issues).toEqual([
				{ path: ['name'], message: 'Give the folder a name.' }
			]);
		}
	});

	it('says a name is too long in the words every other long name gets', () => {
		// Neither the sentence nor the number is written here: a folder's name is
		// the same kind of field as a comparison's or an exam's, so it must get the
		// same sentence, and the ceiling comes off the request rather than out of
		// this file — otherwise a bound that moves on the wire leaves a green test
		// asserting a number nothing enforces any more.
		const max = CreateReaderFolderRequest.shape.name.maxLength ?? 0;
		expect(max).toBeGreaterThan(0);
		const checked = folderRequestOf({ name: 'a'.repeat(max + 1) });
		expect(checked.ok ? null : checked.issues[0]?.message).toBe(tooLong('name', max));
		expect(folderRequestOf({ name: 'a'.repeat(max) }).ok).toBe(true);
	});
});

describe('the folder form the web renders', () => {
	it('puts the SAME sentence under the field that the shared submit toasts', async () => {
		const web = await zod4Client(FolderForm).validate({ name: '' } as never);
		expect(web.success).toBe(false);
		expect(web.success ? [] : web.issues.map((i) => i.message)).toEqual([
			'Give the folder a name.'
		]);

		const shared = folderRequestOf({ name: '' });
		expect(shared.ok ? [] : shared.issues.map((i) => i.message)).toEqual([
			'Give the folder a name.'
		]);
	});

	it('survives the superforms adapters the page hands it to', () => {
		expect(zod4(FolderForm).defaults).toMatchObject({ name: '' });
	});
});
