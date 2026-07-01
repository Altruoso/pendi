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
import { fetch as tauriHttpFetch } from '@tauri-apps/plugin-http';
import { openUrl } from '@tauri-apps/plugin-opener';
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
	try {
		const res = await tauriHttpFetch(`${apiBase()}/auth/one-time-token/generate`, {
			headers: { Authorization: `Bearer ${conn.token ?? ''}` }
		});
		if (!res.ok) return null;
		const data = (await res.json()) as { token?: string };
		return data.token ?? null;
	} catch {
		return null;
	}
}

// One-shot: when the user returns from the browser (the webview regains
// visibility), reload so the tree they grew — saved server-side — is pulled into
// the app (its dashboard board loads once per session, so a live refresh needs a
// reboot). Armed only after a successful handoff; disarms after firing once.
let returnArmed = false;
function armReturnRefresh(): void {
	if (returnArmed || typeof document === 'undefined') return;
	returnArmed = true;
	const onVisible = () => {
		if (document.visibilityState !== 'visible') return;
		document.removeEventListener('visibilitychange', onVisible);
		returnArmed = false;
		location.reload();
	};
	document.addEventListener('visibilitychange', onVisible);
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
	// forwards to `next`. The studio returns to `/` on the web after saving.
	const webOrigin = apiBase().replace(/\/api$/, '');
	const studioParams = new URLSearchParams({ return: '/' });
	if (opts?.spec) studioParams.set('spec', btoa(JSON.stringify(opts.spec)));
	const studioPath = `/tree-studio/index.html?${studioParams.toString()}`;
	const url = `${webOrigin}/auth/callback#ott=${encodeURIComponent(ott)}&next=${encodeURIComponent(studioPath)}`;
	try {
		armReturnRefresh();
		await openUrl(url);
		toast.info('Finish growing your tree in the browser — it will appear here when you come back.');
	} catch {
		returnArmed = false;
		toast.error("Couldn't open the browser to grow your tree.");
	}
}
