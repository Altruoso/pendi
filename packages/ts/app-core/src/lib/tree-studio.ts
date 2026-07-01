// Bridges the app to the standalone, cross-origin-isolated Tree Studio page. The
// studio runs the FloraSynth wasm (which the main app deliberately never loads),
// bakes a tree, and drops it in IndexedDB; on return the app picks it up here and
// persists it to the library in a mode-aware way (hosted → S3 via the API). See
// @pendi/florasynth handoff.ts for the shared IndexedDB contract.
import { takeHandoff, writeHandoff, type TreeHandoff } from '@pendi/florasynth';
import type { LibraryItem, TreeSpec } from '@pendi/types';
import { api, ServerRequiredError } from './api.js';
import { runtime } from './runtime.js';
import { treeLibrary } from './tree-library.svelte.js';

/** The canonical studio url (explicit index.html — static hosts don't all resolve
 *  a bare directory). It is a separate top-level page, not an app route. */
export const TREE_STUDIO_URL = '/tree-studio/index.html';

/** Navigate to the studio. `returnUrl` defaults to the current location so the
 *  user lands back where they were; an existing `spec` prefills it for editing. */
export function openTreeStudio(opts?: { spec?: TreeSpec; returnUrl?: string }): void {
	// Mobile (iOS + Android) can't run the FloraSynth engine, so the native shell
	// provides a handoff that opens the studio in the hosted web portal (logged
	// in) instead. When present it owns the whole flow — never fall through to the
	// inline studio.
	const external = runtime.openTreeStudioExternal();
	if (external) {
		void external(opts?.spec ? { spec: opts.spec } : undefined);
		return;
	}
	const ret = opts?.returnUrl ?? location.pathname + location.search;
	const params = new URLSearchParams({ return: ret });
	if (opts?.spec) params.set('spec', btoa(JSON.stringify(opts.spec)));
	location.href = `${TREE_STUDIO_URL}?${params.toString()}`;
}

/**
 * If the studio left a baked tree in IndexedDB, persist it and create the library
 * item. {@link api.saveTree} is mode-agnostic: hosted/self-hosted upload the blob
 * + thumbnail to S3, on-device stores them inline. Returns the new item (and
 * primes the resolver), or null when there's nothing pending. The handoff is
 * REMOVED atomically up front, so a double mount or two pages calling this can't
 * each save the same tree — only the first sees it. Safe to call on every mount.
 */
export async function consumePendingTree(): Promise<LibraryItem | null> {
	let handoff: TreeHandoff | null;
	try {
		handoff = await takeHandoff();
	} catch {
		return null;
	}
	if (!handoff) return null;
	try {
		const item = await api.saveTree({
			blob: handoff.blob,
			thumbnail: await handoff.thumbnail.arrayBuffer(),
			spec: handoff.spec,
			keywords: []
		});
		treeLibrary.prime(item);
		return item;
	} catch (err) {
		if (err instanceof ServerRequiredError) {
			// A mode with no library storage at all (e.g. byok on the web shell, which
			// has no local store) — put the baked tree back so it survives until the
			// user connects somewhere that can hold it.
			await writeHandoff(handoff).catch(() => undefined);
			console.info('Tree save deferred: this mode has no library storage.');
			return null;
		}
		// A real failure — leave it removed so the app doesn't retry forever.
		console.warn('Could not save the new tree', err);
		return null;
	}
}
