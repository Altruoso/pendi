/**
 * The reader's two write shapes, and the wording their refusals get. Each has TWO
 * submit paths — a web `<form>` and the iOS native sheet, whose rows submit through
 * a plain function with no DOM form in the path — so the SENTENCE has to be shared
 * as much as the parse is.
 *
 * The rules stay entirely `SubscribeFeedRequest` / `CreateReaderFolderRequest`;
 * this file adds no bound of its own.
 *
 * Pure and dependency-light on purpose (no `$lib`, no Svelte): `vitest.config.ts`
 * runs without SvelteKit's resolution.
 */
import { z } from 'zod';
import { CreateReaderFolderRequest, SubscribeFeedRequest } from '@pendi/types';
import { cappedCopy, issuesFrom, type CopyMap, type FormResult } from '../form-copy.js';

/** The add-feed fields. Permissive on purpose — {@link subscribeRequestOf} does
 *  the judging, against the request that actually gets sent. */
const SubscribeFields = z.object({
	url: z.string().default(''),
	folderId: z.string().optional()
});
export type SubscribeFormData = z.infer<typeof SubscribeFields>;

/** `z.url()` raises `invalid_format` for an empty field and for `example.com`
 *  alike, and the answer to both is to say what a feed address looks like. */
const SUBSCRIBE_COPY: CopyMap = {
	'url:invalid_format': 'Pendi needs a full web address, like https://example.com/feed.xml.'
};

/** The subscription to send, or why it was refused. */
export function subscribeRequestOf(d: SubscribeFormData): FormResult<SubscribeFeedRequest> {
	const candidate = { url: d.url.trim(), folderId: d.folderId || undefined };
	const parsed = SubscribeFeedRequest.safeParse(candidate);
	if (parsed.success) return { ok: true, request: parsed.data };
	return { ok: false, issues: issuesFrom(parsed.error.issues, candidate, SUBSCRIBE_COPY) };
}

export const SubscribeForm = SubscribeFields.superRefine((d, ctx) => {
	const checked = subscribeRequestOf(d);
	if (checked.ok) return;
	for (const issue of checked.issues) {
		ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
	}
});

const FolderFields = z.object({ name: z.string().default('') });
export type FolderFormData = z.infer<typeof FolderFields>;

/** The ceiling's wording is `cappedCopy`'s, and the number in it is read off
 *  `CreateReaderFolderRequest` rather than written here. */
const FOLDER_COPY: CopyMap = {
	'name:too_small': 'Give the folder a name.',
	...cappedCopy('name', CreateReaderFolderRequest.shape.name, 'name')
};

/** The folder name to save, or why it was refused. The schema trims before it
 *  measures, so the name that comes back is the one that gets stored. */
export function folderRequestOf(d: FolderFormData): FormResult<CreateReaderFolderRequest> {
	const parsed = CreateReaderFolderRequest.safeParse(d);
	if (parsed.success) return { ok: true, request: parsed.data };
	return { ok: false, issues: issuesFrom(parsed.error.issues, d, FOLDER_COPY) };
}

/** One form serves a create and a rename, so one schema serves both. */
export const FolderForm = FolderFields.superRefine((d, ctx) => {
	const checked = folderRequestOf(d);
	if (checked.ok) return;
	for (const issue of checked.issues) {
		ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
	}
});
