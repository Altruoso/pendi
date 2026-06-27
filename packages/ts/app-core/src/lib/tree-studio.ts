// Bridges the app to the standalone, cross-origin-isolated Tree Studio page. The
// studio runs the FloraSynth wasm (which the main app deliberately never loads),
// bakes a tree, and drops it in IndexedDB; on return the app picks it up here and
// persists it to the library in a mode-aware way (hosted → S3 via the API). See
// @pendi/florasynth handoff.ts for the shared IndexedDB contract.
import { clearHandoff, readHandoff, type TreeHandoff } from '@pendi/florasynth';
import type { CreateLibraryItemRequest, LibraryItem, TreeSpec } from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { treeLibrary } from './tree-library.svelte.js';

/** The canonical studio url (explicit index.html — static hosts don't all resolve
 *  a bare directory). It is a separate top-level page, not an app route. */
export const TREE_STUDIO_URL = '/tree-studio/index.html';

/** Navigate to the studio. `returnUrl` defaults to the current location so the
 *  user lands back where they were; an existing `spec` prefills it for editing. */
export function openTreeStudio(opts?: { spec?: TreeSpec; returnUrl?: string }): void {
	const ret = opts?.returnUrl ?? location.pathname + location.search;
	const params = new URLSearchParams({ return: ret });
	if (opts?.spec) params.set('spec', btoa(JSON.stringify(opts.spec)));
	location.href = `${TREE_STUDIO_URL}?${params.toString()}`;
}

async function putObject(url: string, headers: Record<string, string>, body: Blob): Promise<void> {
	const res = await fetch(url, { method: 'PUT', headers, body });
	if (!res.ok) throw new Error(`Upload failed (${res.status})`);
}

/**
 * If the studio left a baked tree in IndexedDB, upload it (blob + thumbnail) and
 * create the library item. Returns the new item (and primes the resolver), or
 * null when there's nothing pending. Always clears the handoff so a failed save
 * doesn't loop. Call once on app mount.
 */
export async function consumePendingTree(): Promise<LibraryItem | null> {
	let handoff: TreeHandoff | null;
	try {
		handoff = await readHandoff();
	} catch {
		return null;
	}
	if (!handoff) return null;
	try {
		const blob = new Blob([handoff.blob], { type: 'application/octet-stream' });
		const blobPresign = await api.presignLibraryUpload({
			contentType: 'application/octet-stream',
			size: blob.size,
			kind: 'tree'
		});
		await putObject(blobPresign.uploadUrl, blobPresign.requiredHeaders, blob);

		const thumbPresign = await api.presignLibraryUpload({
			contentType: 'image/png',
			size: handoff.thumbnail.size,
			kind: 'tree'
		});
		await putObject(thumbPresign.uploadUrl, thumbPresign.requiredHeaders, handoff.thumbnail);

		const req: CreateLibraryItemRequest = {
			kind: 'tree',
			scope: 'user',
			keywords: [],
			rawKey: blobPresign.rawKey,
			thumbRawKey: thumbPresign.rawKey,
			treeSpec: handoff.spec
		};
		const item = await api.createLibraryItem(req);
		treeLibrary.prime(item);
		await clearHandoff().catch(() => undefined);
		return item;
	} catch (err) {
		if (err instanceof ServerRequiredError) {
			// Standalone (byok/on-device) can't persist via the API yet — keep the
			// baked tree in the handoff so it isn't lost when that path lands.
			console.info('Tree save deferred: on-device persistence not wired yet.');
			return null;
		}
		// A real failure — drop the handoff so the app doesn't retry forever.
		console.warn('Could not save the new tree', err);
		await clearHandoff().catch(() => undefined);
		return null;
	}
}
