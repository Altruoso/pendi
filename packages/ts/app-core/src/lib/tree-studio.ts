// Bridges the app to the standalone, cross-origin-isolated Tree Studio page: it
// runs the FloraSynth wasm (which the main app deliberately never loads), bakes a
// tree and drops it in IndexedDB, and on return this persists it to the library.
// The shared IndexedDB contract is @pendi/florasynth's handoff.ts.
import { takeHandoff, writeHandoff, type TreeHandoff } from '@pendi/florasynth';
import type { LibraryItem, TreeSpec } from '@pendi/types';
import { dashboards } from '@pendi/widgets';
import { api, ServerRequiredError } from './api.js';
import { auth } from './auth.svelte.js';
import { runtime } from './runtime.js';
import { treeLibrary } from './tree-library.svelte.js';

/** A separate top-level page, not an app route. Explicit index.html because
 *  static hosts don't all resolve a bare directory. */
export const TREE_STUDIO_URL = '/tree-studio/index.html';

/** The link the browser hands back to the native app. An https App Link on the
 *  CURRENT origin, so prod opens the app directly with no custom-scheme gesture
 *  gate and everywhere else falls through to `pendi://tree/planted`. */
export function treeReturnHref(itemId: string): string {
	return `${location.origin}/link/tree/planted?item=${encodeURIComponent(itemId)}`;
}

// localStorage rather than session, because the studio runs in the SYSTEM browser
// and the result comes back via a deep link that can cold-relaunch the app.
const SOURCE_WIDGET_KEY = 'pendi_tree_studio_source_widget';
const SOURCE_WIDGET_TTL_MS = 60 * 60 * 1000; // an hour-old record is an abandoned session

// Set only on the external (mobile) path, so it is inert on web/desktop.
const PENDING_GROW_KEY = 'pendi_tree_grow_pending';
const PENDING_GROW_TTL_MS = 60 * 60 * 1000;

// Written synchronously by the deep-link handler, so it survives the armed
// return-reload racing it.
const PENDING_PLACEMENT_KEY = 'pendi_pending_tree_placement';
const PENDING_PLACEMENT_TTL_MS = 24 * 60 * 60 * 1000;

function setPendingGrow(): void {
	try {
		localStorage.setItem(PENDING_GROW_KEY, JSON.stringify({ at: Date.now() }));
	} catch {
		/* the deep link is the primary path; the fallback is best-effort */
	}
}
function clearPendingGrow(): void {
	try {
		localStorage.removeItem(PENDING_GROW_KEY);
	} catch {
		/* ignore */
	}
}

/** Navigate to the studio. `returnUrl` defaults to the current location so the
 *  user lands back where they were; an existing `spec` prefills it for editing. */
export async function openTreeStudio(opts?: {
	spec?: TreeSpec;
	returnUrl?: string;
	sourceWidgetUid?: string;
}): Promise<void> {
	// Up front, so BOTH paths record it.
	try {
		if (opts?.sourceWidgetUid)
			localStorage.setItem(
				SOURCE_WIDGET_KEY,
				JSON.stringify({ uid: opts.sourceWidgetUid, at: Date.now() })
			);
		// Cleared and not left, so an abandoned session cannot misdirect this fill.
		else localStorage.removeItem(SOURCE_WIDGET_KEY);
	} catch {
		/* best-effort */
	}

	// A just-added empty Tree widget must reach the server BEFORE the handoff tears
	// the app down: its debounced save dies with the page, the return trip's
	// reconcile drops it, and the recorded uid then points at nothing.
	await dashboards.flush();

	// Mobile can't run the FloraSynth engine. When the shell offers a handoff it
	// owns the whole flow — never fall through to the inline studio.
	const external = runtime.openTreeStudioExternal();
	if (external) {
		setPendingGrow(); // the browser bakes + uploads; the app places on return
		void external(opts?.spec ? { spec: opts.spec } : undefined);
		return;
	}
	const ret = opts?.returnUrl ?? location.pathname + location.search;
	const params = new URLSearchParams({ return: ret });
	if (opts?.spec) params.set('spec', btoa(JSON.stringify(opts.spec)));
	location.href = `${TREE_STUDIO_URL}?${params.toString()}`;
}

/** Read-and-clear the placement recorded when the studio was opened. */
export function takeTreeStudioSourceWidget(): string | null {
	try {
		const raw = localStorage.getItem(SOURCE_WIDGET_KEY);
		if (!raw) return null;
		localStorage.removeItem(SOURCE_WIDGET_KEY);
		const parsed = JSON.parse(raw) as { uid?: string; at?: number };
		if (typeof parsed.uid !== 'string') return null;
		if (!parsed.at || Date.now() - parsed.at > SOURCE_WIDGET_TTL_MS) return null;
		return parsed.uid;
	} catch {
		return null;
	}
}

/** Fill-else-add placement, in that order: the launching widget on any board (a
 *  regrow REPLACES what it holds), then any empty Tree widget on the active
 *  board, else a new tile. Idempotent against a redelivery or a double mount. */
export async function placeSavedTree(
	itemId: string,
	opts?: { sourceWidgetUid?: string | null }
): Promise<void> {
	if (auth.isLoggedIn) await dashboards.ready; // let the server board load first
	const cfgId = (w: { config?: unknown }) =>
		(w.config as { treeItemId?: string } | undefined)?.treeItemId;
	if (dashboards.all.some((d) => d.widgets.some((w) => w.type === 'tree' && cfgId(w) === itemId)))
		return;
	// A placement only points AT the tree entity, so repointing one is safe.
	const src = opts?.sourceWidgetUid
		? dashboards.all
				.flatMap((d) => d.widgets)
				.find((w) => w.uid === opts.sourceWidgetUid && w.type === 'tree')
		: undefined;
	if (src && dashboards.setConfigAnywhere(src.uid, { treeItemId: itemId })) return;
	const empty = dashboards.active.widgets.find((w) => w.type === 'tree' && !cfgId(w));
	if (empty) dashboards.setConfig(empty.uid, { treeItemId: itemId });
	else dashboards.add('tree', 'tile', { treeItemId: itemId });
}

export function stashTreePlacement(itemId: string): void {
	try {
		localStorage.setItem(PENDING_PLACEMENT_KEY, JSON.stringify({ id: itemId, at: Date.now() }));
	} catch {
		/* best-effort — without storage the visibility reload still syncs the library */
	}
}

/** Safe to call on every mount, and consumes ONLY once signed in: placing earlier
 *  mutates the un-reconciled board and is dropped by the server load, where left
 *  in place the next signed-in mount picks it up (24 h TTL). */
export async function consumeStashedTreePlacement(): Promise<boolean> {
	if (!auth.loaded || !auth.isLoggedIn) return false;
	// Its own try, so a storage failure means "no stash" and never a failed
	// placement — `placeSavedTree` errors must propagate.
	const readStash = (): string | null => {
		try {
			const raw = localStorage.getItem(PENDING_PLACEMENT_KEY);
			if (!raw) return null;
			localStorage.removeItem(PENDING_PLACEMENT_KEY);
			const parsed = JSON.parse(raw) as { id?: string; at?: number };
			if (typeof parsed.id !== 'string') return null;
			if (!parsed.at || Date.now() - parsed.at > PENDING_PLACEMENT_TTL_MS) return null;
			return parsed.id;
		} catch {
			return null;
		}
	};
	const itemId = readStash();
	if (itemId === null) return false;
	await placeSavedTree(itemId, { sourceWidgetUid: takeTreeStudioSourceWidget() });
	clearPendingGrow();
	return true;
}

/** Fallback for a return WITHOUT the deep link firing, so no item id arrives.
 *  Acts only while a grow is pending, and {@link placeSavedTree} keeps it
 *  idempotent with the deep-link path. */
export async function consumePendingGrowFallback(): Promise<boolean> {
	if (!auth.loaded || !auth.isLoggedIn) return false;
	let startedAt: number;
	try {
		const raw = localStorage.getItem(PENDING_GROW_KEY);
		if (!raw) return false;
		const parsed = JSON.parse(raw) as { at?: number };
		if (!parsed.at || Date.now() - parsed.at > PENDING_GROW_TTL_MS) {
			clearPendingGrow();
			return false;
		}
		startedAt = parsed.at;
	} catch {
		return false;
	}
	let newest: LibraryItem | undefined;
	try {
		const trees = await api.listLibraryItems(['tree']);
		// Only a tree created since the grow started, so a bake that never finished
		// does not re-place an older one. The skew is for clock drift.
		newest = trees
			.filter((t) => t.owned && Date.parse(t.createdAt) >= startedAt - 60_000)
			.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
	} catch {
		return false; // offline / transient — leave the marker for a later mount
	}
	if (!newest) return false; // upload not finished yet; keep the marker within TTL
	clearPendingGrow();
	treeLibrary.prime(newest);
	await placeSavedTree(newest.id, { sourceWidgetUid: takeTreeStudioSourceWidget() });
	return true;
}

// Where a page OTHER than Today puts an app-bound handoff it won the
// exactly-once take of, so Today can still offer the return.
const RETURN_OFFER_KEY = 'pendi_tree_return_offer';

export function offerTreeReturn(itemId: string): void {
	try {
		sessionStorage.setItem(RETURN_OFFER_KEY, JSON.stringify({ id: itemId, at: Date.now() }));
	} catch {
		/* session-only is fine */
	}
}

/** Read-and-clear the pending return offer (1 h TTL). */
export function takeTreeReturnOffer(): string | null {
	try {
		const raw = sessionStorage.getItem(RETURN_OFFER_KEY);
		if (!raw) return null;
		sessionStorage.removeItem(RETURN_OFFER_KEY);
		const parsed = JSON.parse(raw) as { id?: string; at?: number };
		if (typeof parsed.id !== 'string') return null;
		if (!parsed.at || Date.now() - parsed.at > SOURCE_WIDGET_TTL_MS) return null;
		return parsed.id;
	} catch {
		return null;
	}
}

/** A consumed studio handoff. `origin: 'app'` is the mobile web handoff — the
 *  widget belongs on the phone's board, not this browser's. */
export interface ConsumedTree {
	item: LibraryItem;
	origin?: 'app';
}

/** Persist whatever the studio left in IndexedDB; null when nothing is pending.
 *  Safe to call on every mount: the handoff is REMOVED atomically up front, so of
 *  a double mount or two pages calling this, only the first sees it. */
export async function consumePendingTree(): Promise<ConsumedTree | null> {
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
		return { item, origin: handoff.origin };
	} catch (err) {
		if (err instanceof ServerRequiredError) {
			// No library storage in this mode: put the baked tree back so it survives
			// until the user connects somewhere that can hold it.
			await writeHandoff(handoff).catch(() => undefined);
			console.info('Tree save deferred: this mode has no library storage.');
			return null;
		}
		// A real failure — leave it removed so the app doesn't retry forever.
		console.warn('Could not save the new tree', err);
		return null;
	}
}
