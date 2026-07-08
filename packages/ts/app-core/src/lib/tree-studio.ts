// Bridges the app to the standalone, cross-origin-isolated Tree Studio page. The
// studio runs the FloraSynth wasm (which the main app deliberately never loads),
// bakes a tree, and drops it in IndexedDB; on return the app picks it up here and
// persists it to the library in a mode-aware way (hosted → S3 via the API). See
// @pendi/florasynth handoff.ts for the shared IndexedDB contract.
import { takeHandoff, writeHandoff, type TreeHandoff } from '@pendi/florasynth';
import type { LibraryItem, TreeSpec } from '@pendi/types';
import { dashboards } from '@pendi/widgets';
import { api, ServerRequiredError } from './api.js';
import { auth } from './auth.svelte.js';
import { runtime } from './runtime.js';
import { treeLibrary } from './tree-library.svelte.js';

/** The canonical studio url (explicit index.html — static hosts don't all resolve
 *  a bare directory). It is a separate top-level page, not an app route. */
export const TREE_STUDIO_URL = '/tree-studio/index.html';

// Which placement launched the studio ("configure → grow new"), so the return
// trip fills THAT widget instead of guessing. sessionStorage survives the
// same-tab round trip through the studio (a separate top-level page).
const SOURCE_WIDGET_KEY = 'pendi_tree_studio_source_widget';
const SOURCE_WIDGET_TTL_MS = 60 * 60 * 1000; // an hour-old record is an abandoned session

// A tree grown FOR this device in another browser (the mobile web handoff hands
// the saved item id back via pendi://tree/planted). Written synchronously by the
// deep-link handler so it survives the armed return-reload racing it.
const PENDING_PLACEMENT_KEY = 'pendi_pending_tree_placement';
const PENDING_PLACEMENT_TTL_MS = 24 * 60 * 60 * 1000;

/** Navigate to the studio. `returnUrl` defaults to the current location so the
 *  user lands back where they were; an existing `spec` prefills it for editing.
 *  Awaits a board flush first: a just-added empty Tree widget must reach the
 *  server BEFORE this same-tab navigation tears the app down, or the return
 *  trip's server reconcile drops it (its debounced save dies with the page). */
export async function openTreeStudio(opts?: {
	spec?: TreeSpec;
	returnUrl?: string;
	sourceWidgetUid?: string;
}): Promise<void> {
	// Mobile (iOS + Android) can't run the FloraSynth engine, so the native shell
	// provides a handoff that opens the studio in the hosted web portal (logged
	// in) instead. When present it owns the whole flow — never fall through to the
	// inline studio.
	const external = runtime.openTreeStudioExternal();
	if (external) {
		void external(opts?.spec ? { spec: opts.spec } : undefined);
		return;
	}
	try {
		if (opts?.sourceWidgetUid)
			sessionStorage.setItem(
				SOURCE_WIDGET_KEY,
				JSON.stringify({ uid: opts.sourceWidgetUid, at: Date.now() })
			);
		// No source (e.g. the library page): clear any stale record from an
		// abandoned session so it can't misdirect this trip's fill.
		else sessionStorage.removeItem(SOURCE_WIDGET_KEY);
	} catch {
		/* session-only is fine */
	}
	await dashboards.flush();
	const ret = opts?.returnUrl ?? location.pathname + location.search;
	const params = new URLSearchParams({ return: ret });
	if (opts?.spec) params.set('spec', btoa(JSON.stringify(opts.spec)));
	location.href = `${TREE_STUDIO_URL}?${params.toString()}`;
}

/** Read-and-clear the placement recorded when the studio was opened. */
export function takeTreeStudioSourceWidget(): string | null {
	try {
		const raw = sessionStorage.getItem(SOURCE_WIDGET_KEY);
		if (!raw) return null;
		sessionStorage.removeItem(SOURCE_WIDGET_KEY);
		const parsed = JSON.parse(raw) as { uid?: string; at?: number };
		if (typeof parsed.uid !== 'string') return null;
		if (!parsed.at || Date.now() - parsed.at > SOURCE_WIDGET_TTL_MS) return null;
		return parsed.uid;
	} catch {
		return null;
	}
}

/**
 * Fill-empty-else-add placement of a saved tree onto THIS device's boards.
 * Prefers the exact widget the studio was launched from (any board — the active
 * board can re-resolve while the user is away), then any empty Tree widget on
 * the active board, else a new tile. Idempotent: replays (a deep-link
 * redelivery, a double mount) never plant the same tree twice.
 */
export async function placeSavedTree(
	itemId: string,
	opts?: { sourceWidgetUid?: string | null }
): Promise<void> {
	if (auth.isLoggedIn) await dashboards.ready; // let the server board load first
	const cfgId = (w: { config?: unknown }) =>
		(w.config as { treeItemId?: string } | undefined)?.treeItemId;
	if (dashboards.all.some((d) => d.widgets.some((w) => w.type === 'tree' && cfgId(w) === itemId)))
		return;
	// Growth/settings live on the tree entity (shared by every placement), so the
	// placement only points at it.
	const src = opts?.sourceWidgetUid
		? dashboards.all
				.flatMap((d) => d.widgets)
				.find((w) => w.uid === opts.sourceWidgetUid && w.type === 'tree' && !cfgId(w))
		: undefined;
	if (src && dashboards.setConfigAnywhere(src.uid, { treeItemId: itemId })) return;
	const empty = dashboards.active.widgets.find((w) => w.type === 'tree' && !cfgId(w));
	if (empty) dashboards.setConfig(empty.uid, { treeItemId: itemId });
	else dashboards.add('tree', 'tile', { treeItemId: itemId });
}

/** Record a deep-linked tree for placement. Synchronous localStorage write so it
 *  survives the handoff's armed return-reload firing before the async placement
 *  runs — the reloaded Today page picks it up. */
export function stashTreePlacement(itemId: string): void {
	try {
		localStorage.setItem(PENDING_PLACEMENT_KEY, JSON.stringify({ id: itemId, at: Date.now() }));
	} catch {
		/* best-effort — without storage the visibility reload still syncs the library */
	}
}

/** Read-and-clear the deep-link stash and place it. Returns whether a tree was
 *  placed (so the caller can toast). Safe to call on every mount. Consumes only
 *  once the session is restored and signed in — a stash always comes from the
 *  HOSTED web handoff, and placing it earlier would mutate the un-reconciled
 *  (or default) board and be dropped by the server load; left in place, the
 *  next signed-in mount picks it up (24 h TTL). */
export async function consumeStashedTreePlacement(): Promise<boolean> {
	if (!auth.loaded || !auth.isLoggedIn) return false;
	let itemId: string | null = null;
	try {
		const raw = localStorage.getItem(PENDING_PLACEMENT_KEY);
		if (!raw) return false;
		localStorage.removeItem(PENDING_PLACEMENT_KEY);
		const parsed = JSON.parse(raw) as { id?: string; at?: number };
		if (typeof parsed.id !== 'string') return false;
		if (!parsed.at || Date.now() - parsed.at > PENDING_PLACEMENT_TTL_MS) return false;
		itemId = parsed.id;
	} catch {
		return false;
	}
	await placeSavedTree(itemId);
	return true;
}

// The "Return to Pendi" doorway when a page OTHER than Today consumed an
// app-origin handoff (the library page can win the exactly-once take): the
// consumer records the saved item here and routes home; Today shows the card.
const RETURN_OFFER_KEY = 'pendi_tree_return_offer';

/** Record that a web-grown, app-bound tree was just saved — Today turns this
 *  into the "Return to Pendi" card. */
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

/** A consumed studio handoff: the saved library item, plus where the studio
 *  session came from (`origin: 'app'` = the mobile web handoff — the widget
 *  belongs on the phone's board, not this browser's). */
export interface ConsumedTree {
	item: LibraryItem;
	origin?: 'app';
}

/**
 * If the studio left a baked tree in IndexedDB, persist it and create the library
 * item. {@link api.saveTree} is mode-agnostic: hosted/self-hosted upload the blob
 * + thumbnail to S3, on-device stores them inline. Returns the new item (and
 * primes the resolver), or null when there's nothing pending. The handoff is
 * REMOVED atomically up front, so a double mount or two pages calling this can't
 * each save the same tree — only the first sees it. Safe to call on every mount.
 */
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
