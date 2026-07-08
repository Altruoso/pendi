// Catch the OAuth return trip. Social sign-in (Discord, Google) opens the system
// browser; the server's bridge bounces it to `pendi://auth/callback#token=…`, and
// the OS hands that URL to the running app via tauri-plugin-deep-link. We adopt
// the token (sign-in) or refresh the linked state (linking) and route onward.
import { isTauri } from '@tauri-apps/api/core';
import { onOpenUrl, getCurrent } from '@tauri-apps/plugin-deep-link';
import { goto } from '$app/navigation';
import { toast } from '@pendi/ui/sonner';
import {
	auth,
	consumeStashedTreePlacement,
	stashTreePlacement,
	syncProfileFromProvider
} from '@pendi/app-core';
import { conn } from './conn.svelte';
import { reconfigureApi } from './runtime';
import { nativeShareBridge } from './share-bridge';
import { disarmReturnRefresh } from './tree-handoff';

// The verified https App Link host (Android App Links / iOS Universal Links).
// Keep in sync with tauri.conf.json → plugins.deep-link.mobile.
const APP_LINK_HOST = 'app.pendi.io';

function isAppLink(u: URL): boolean {
	return u.protocol === 'https:' && u.host === APP_LINK_HOST;
}

// Scheme-agnostic route key. `pendi://tree/planted` and the verified App Link
// `https://app.pendi.io/link/tree/planted` both reduce to `tree/planted`: custom
// schemes carry the route in host+path; App Links carry it under the `/link/`
// namespace (the pathPrefix the OS verifies), so strip that first.
function routeKey(u: URL): string {
	if (u.protocol === 'pendi:') return `${u.host}${u.pathname}`.replace(/\/+$/, '');
	return u.pathname.replace(/^\/+link\/+/, '').replace(/^\/+|\/+$/g, '');
}

// Exactly-once acceptance of tree/planted deliveries. Durable (localStorage,
// last 20 ids) because the SAME url is redelivered across process restarts.
const TREE_SEEN_KEY = 'pendi_tree_planted_seen';
function seenTreeItem(item: string): boolean {
	try {
		const seen = JSON.parse(localStorage.getItem(TREE_SEEN_KEY) ?? '[]') as string[];
		if (seen.includes(item)) return true;
		localStorage.setItem(TREE_SEEN_KEY, JSON.stringify([...seen.slice(-19), item]));
		return false;
	} catch {
		return false;
	}
}

async function handle(raw: string): Promise<void> {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return;
	}
	// Accept the custom scheme (universal) OR a verified https App Link on the prod
	// host — the latter opens the app with no browser gesture gate.
	if (u.protocol !== 'pendi:' && !isAppLink(u)) return;
	const route = routeKey(u);

	// Pendi was opened as a share target: hand off to the /share flow, which reads
	// the queued items via getPendingShares(). Don't read/clear the queue here.
	// Share is custom-scheme only (the OS emits it); App Links never carry it.
	if (u.protocol === 'pendi:' && route === 'share') {
		await goto('/share');
		return;
	}

	// A tree grown in the browser for this device (the mobile studio handoff):
	// place it on THIS device's board. Stash synchronously FIRST — the handoff's
	// armed return-reload can fire before the placement finishes, and the reloaded
	// Today page then picks the stash up instead of losing the tree.
	if (route === 'tree/planted') {
		const item = u.searchParams.get('item');
		if (!item) return;
		// Android REDELIVERS the launch intent on every recents relaunch/reload
		// (getCurrent re-reads it forever), so each item is honored exactly once —
		// else an abandoned or deleted tree resurrects on every cold start.
		if (seenTreeItem(item)) return;
		stashTreePlacement(item);
		disarmReturnRefresh();
		// Let the session restore settle before placing: on a cold launch this
		// handler outruns the layout's auth.restore(), and placing against a
		// logged-out default board would be clobbered by the server reconcile.
		// restore() is a no-op once loaded.
		await auth.restore().catch(() => undefined);
		await goto('/');
		if (await consumeStashedTreePlacement())
			toast.success('Your new tree is planted on your dashboard.');
		return;
	}

	// Auth callback is custom-scheme only — the OAuth bridge 302s to pendi://.
	if (u.protocol !== 'pendi:' || route !== 'auth/callback') return;

	const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
	const token = hash.get('token');
	const error = hash.get('error');
	const isNew = u.searchParams.get('new') === '1';
	const isLink = u.searchParams.get('link') === '1';
	// Which provider just linked (so the settings view can confirm it by name).
	// Sign-in doesn't carry it — the token is all we need there.
	const provider = u.searchParams.get('provider') ?? 'discord';

	if (error || !token) {
		toast.error(
			error === 'account_not_linked'
				? 'An account with that email already exists. Sign in, then connect it from Settings.'
				: 'Sign-in didn’t finish. Try again, or use your email.'
		);
		if (!isLink) await goto('/welcome');
		return;
	}

	if (isLink) {
		// Already signed in; the token is the same session. Just refresh the view.
		conn.setToken(token);
		await goto(`/settings/account?linked=${provider}`);
		return;
	}

	// Sign-in / sign-up: persist the session (preserving a custom server if set),
	// rebuild the api client, then adopt the user into the shared auth store.
	// A network/API failure anywhere here must still resolve the flow (toast +
	// back to /welcome) rather than leaving the app stuck on a half-done deep link.
	try {
		const mode = conn.mode === 'custom' ? 'custom' : 'hosted';
		await conn.connectRemote(mode, conn.apiUrl, token);
		await reconfigureApi();
		const ok = await auth.completeOAuth(token);
		if (!ok) {
			await goto('/welcome');
			return;
		}
		if (isNew) {
			// Seed profile defaults (avatar now; name via onboarding) from the
			// provider. Best-effort — never block sign-in.
			try {
				await syncProfileFromProvider();
			} catch {
				/* ignore — onboarding still works */
			}
		}
		// New social signups go to the native profile wizard (the shell hosts it
		// at /welcome/profile, not the web shell's /onboarding).
		await goto(isNew ? '/welcome/profile' : '/');
	} catch {
		toast.error('Sign-in didn’t finish. Try again, or use your email.');
		await goto('/welcome');
	}
}

/** Wire deep-link handling. No-op outside Tauri (plain-browser dev). */
export async function initDeepLinks(): Promise<void> {
	if (!isTauri()) return;
	// Links delivered while the app is already running.
	await onOpenUrl((urls) => {
		if (urls[0]) void handle(urls[0]);
	});
	// Launched cold via a deep link.
	try {
		const current = await getCurrent();
		if (current?.[0]) await handle(current[0]);
	} catch {
		// getCurrent isn't available in every context — ignore.
	}
}

/**
 * Drive the /share flow when content is shared INTO Pendi.
 *
 * iOS hands us a `pendi://share` deep link (handled by initDeepLinks), but Android
 * delivers an ACTION_SEND intent straight to the activity with no URL — there's no deep
 * link to catch — so we navigate from the plugin's share queue instead:
 *  - a fresh share while we're running fires the `onShare` nudge → /share;
 *  - a cold-launch share (or an unfinished one from a previous run) is caught by a
 *    launch-time queue check → /share.
 * The queue is only non-empty when a share is unhandled (send and cancel both drain it),
 * so this never hijacks a normal launch. No-op without a native share bridge (web/desktop).
 */
export async function initShareInbox(): Promise<void> {
	if (!isTauri()) return;
	const bridge = await nativeShareBridge();
	if (!bridge?.getPendingShares) return;

	try {
		// Warm shares (Android onNewIntent). iOS emits no event here — its deep link covers it.
		await bridge.onShare?.(() => void goto('/share'));
	} catch {
		// Best-effort nudge; the launch check below is the reliable path.
	}

	try {
		const pending = await bridge.getPendingShares();
		if (pending.items.length > 0) await goto('/share');
	} catch {
		// No queue access → nothing to surface.
	}
}
