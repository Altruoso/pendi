// Mobile (iOS + Android) Tree Studio handoff. FloraSynth can't grow a tree on
// either: the vendored library ships only DESKTOP binaries — a macOS-platform
// `.dylib` and a Linux/glibc x86-64 `.so` — neither of which loads on iOS
// (arm64-apple-ios) or Android (arm64 + Bionic), and there's no wasm fallback
// (iOS WKWebView lacks the cross-origin-isolated wasm the studio needs). So on
// mobile the shared `openTreeStudio()` delegates here instead of navigating to
// the (broken) inline studio: we open the hosted web portal in the SYSTEM
// browser, already logged in as the same user, landing on the studio. The tree
// is grown + saved server-side there, and syncs back to this app on return.
//
// Only remote (hosted/custom) connections can round-trip — an on-device/local
// connection has no shared server for a web-grown tree to sync through, so that
// case degrades to a plain "not available" message.
import { openUrl } from '@tauri-apps/plugin-opener';
import { runtime } from '@pendi/app-core';
import { toast } from '@pendi/ui/sonner';
import type { TreeSpec } from '@pendi/types';
import { conn } from './conn.svelte';
import { DEFAULT_API_URL } from './api';

/** The active API base (includes the `/api` prefix). */
function apiBase(): string {
	return (conn.apiUrl || DEFAULT_API_URL).replace(/\/+$/, '');
}

/**
 * Mint a single-use handoff token from the current session. Authenticated with
 * the native bearer; the short-lived token (3 min, hashed at rest) is what
 * travels in the handoff URL so the raw session bearer never does.
 */
async function mintOneTimeToken(): Promise<string | null> {
	// Use the app's configured fetch (browser+logged in dev, http plugin in
	// release) so this call is CORS-handled and visible in the dev logs, exactly
	// like every other API call — not a raw plugin fetch that fails silently.
	const url = `${apiBase()}/auth/one-time-token/generate`;
	try {
		const res = await runtime.fetchImpl()(url, {
			headers: { Authorization: `Bearer ${conn.token ?? ''}` }
		});
		if (!res.ok) {
			const body = await res.text().catch(() => '');
			// A 404 here means the API predates the oneTimeToken plugin (needs deploy).
			console.warn(
				`tree handoff: ${res.status} from one-time-token/generate — ${body.slice(0, 200)}`
			);
			return null;
		}
		const data = (await res.json()) as { token?: string };
		if (!data.token) console.warn('tree handoff: one-time-token/generate returned no token');
		return data.token ?? null;
	} catch (e) {
		console.warn('tree handoff: one-time-token/generate request failed', e);
		return null;
	}
}

// One-shot: when the user returns from the browser (the webview regains
// visibility), reload so the tree they grew — saved server-side — is pulled into
// the app (its dashboard board loads once per session, so a live refresh needs a
// reboot). Armed only after a successful handoff; disarms after firing once.
// This is the FALLBACK return path — the primary one is the pendi://tree/planted
// deep link the web hands back after saving, whose handler disarms this.
let returnArmed = false;
let onVisible: (() => void) | null = null;
function armReturnRefresh(): void {
	if (returnArmed || typeof document === 'undefined') return;
	returnArmed = true;
	onVisible = () => {
		if (document.visibilityState !== 'visible') return;
		disarmReturnRefresh();
		location.reload();
	};
	document.addEventListener('visibilitychange', onVisible);
}

/** Cancel the armed return-reload — the deep-link return supersedes it (its
 *  handler stashes + places the tree itself; a reload on top would be noise). */
export function disarmReturnRefresh(): void {
	if (onVisible) document.removeEventListener('visibilitychange', onVisible);
	onVisible = null;
	returnArmed = false;
}

/**
 * Mobile `openTreeStudio` override — see the module comment. Wired onto the
 * runtime only on mobile (its presence is the "intercept the studio" signal for
 * app-core).
 */
export async function treeStudioHandoff(opts?: { spec?: TreeSpec }): Promise<void> {
	// On-device mode has no shared server to sync a web-grown tree back through.
	if (conn.mode === 'local') {
		toast.info(
			'Growing a new tree needs a hosted account — it is not available in on-device mode.'
		);
		return;
	}
	const ott = await mintOneTimeToken();
	if (!ott) {
		toast.error("Couldn't open the tree studio. Please try again.");
		return;
	}
	// Land on the studio via the web `/auth/callback`, which adopts the token then
	// forwards to `next`. `app=1` tags the session as app-launched, and the studio
	// returns to the minimal `/tree-return` page (not the full web dashboard): it
	// uploads the tree and deep-links straight back into this app via
	// pendi://tree/planted, where THIS device plants it on the launching widget.
	const webOrigin = apiBase().replace(/\/api$/, '');
	const studioParams = new URLSearchParams({ return: '/tree-return', app: '1' });
	if (opts?.spec) studioParams.set('spec', btoa(JSON.stringify(opts.spec)));
	const studioPath = `/tree-studio/index.html?${studioParams.toString()}`;
	const url = `${webOrigin}/auth/callback#ott=${encodeURIComponent(ott)}&next=${encodeURIComponent(studioPath)}`;
	try {
		armReturnRefresh();
		await openUrl(url);
		toast.info('Finish growing your tree in the browser — it will appear here when you come back.');
	} catch {
		// Full disarm (listener included) — just resetting the flag would orphan
		// the attached closure, and a later arm's disarm couldn't remove it.
		disarmReturnRefresh();
		toast.error("Couldn't open the browser to grow your tree.");
	}
}
