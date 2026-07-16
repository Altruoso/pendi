import { toast } from 'svelte-sonner';
import { goto } from '$app/navigation';
import { api } from './api.js';
import { runtime } from './runtime.js';

const serverBacked = () => {
	const mode = runtime.mode();
	return mode === 'hosted' || mode === 'self-hosted';
};

const SW_URL = '/service-worker.js';

/**
 * Owns push registration for both transports:
 *  - native (mobile): FCM/APNs token via the native bridge, registered
 *    automatically after auth.
 *  - web: Web Push (VAPID + service worker), strictly opt-in via a settings
 *    toggle — never prompted on load.
 * On standalone (on-device) there's no server to push from, so everything is a
 * no-op.
 */
class Notifications {
	/** Whether a Web Push subscription is currently active (reactive for settings). */
	webEnabled = $state(false);

	#foregroundUnsub: (() => void) | null = null;
	#tapUnsub: (() => void) | null = null;
	#nativeToken: string | null = null;

	/** Native auto-registration after auth. No-op on web/desktop/on-device. */
	async registerIfEnabled(): Promise<void> {
		if (!serverBacked()) return;
		const native = runtime.notifications();
		if (!native) return; // web uses opt-in enableWebPush(); desktop has none
		try {
			if (!(await native.requestPermission())) return;
			const reg = await native.registerForPush();
			if (!reg) return;
			this.#nativeToken = reg.token;
			await api.registerDevice({
				transport: reg.platform === 'ios' ? 'apns' : 'fcm',
				platform: reg.platform,
				token: reg.token
			});
			if (!this.#foregroundUnsub) {
				this.#foregroundUnsub = await native.onForeground((n) => {
					if (n.title || n.body) toast(n.title ?? 'Pendi', { description: n.body });
				});
			}
			if (!this.#tapUnsub) {
				// Tapping a notification (incl. a cold start) deep-links to the
				// content it's about — the native counterpart of the web service
				// worker's notificationclick handler.
				this.#tapUnsub = await native.onNotificationTapped((n) => {
					const path = deepLinkForPush(n.data);
					// eslint-disable-next-line svelte/no-navigation-without-resolve -- dynamic /social/c|/f route, not in the typed route union
					if (path) void goto(path);
				});
			}
		} catch {
			/* best-effort — a denied prompt or transient error just means no push */
		}
	}

	/** Tear down on logout: drop this device's token(s) + stop listening. */
	async unregister(): Promise<void> {
		if (this.#foregroundUnsub) {
			this.#foregroundUnsub();
			this.#foregroundUnsub = null;
		}
		if (this.#tapUnsub) {
			this.#tapUnsub();
			this.#tapUnsub = null;
		}
		const token = this.#nativeToken;
		this.#nativeToken = null;
		try {
			if (token) await api.unregisterDevice({ token });
		} catch {
			/* best-effort */
		}
		await this.disableWebPush().catch(() => {});
	}

	// ── Web Push (opt-in) ────────────────────────────────────────────────────

	/** True when this browser can do Web Push (and we're server-backed). */
	webPushSupported(): boolean {
		return (
			serverBacked() &&
			typeof navigator !== 'undefined' &&
			'serviceWorker' in navigator &&
			typeof window !== 'undefined' &&
			'PushManager' in window &&
			'Notification' in window
		);
	}

	/** Subscribe this browser to Web Push (prompts for permission). */
	async enableWebPush(): Promise<boolean> {
		if (!this.webPushSupported()) return false;
		if (Notification.permission === 'denied') return false;
		const permission = await Notification.requestPermission();
		if (permission !== 'granted') return false;
		const publicKey = await api.getVapidKey();
		if (!publicKey) return false; // server has web push disabled

		let sub: PushSubscription;
		try {
			const reg = await navigator.serviceWorker.register(SW_URL);
			await navigator.serviceWorker.ready;
			const appServerKey = urlBase64ToUint8Array(publicKey);
			// Reuse an existing subscription only if it was created with THIS VAPID
			// key. Chrome & Firefox throw `InvalidStateError` if you re-subscribe with
			// a different applicationServerKey (e.g. the server's key changed since an
			// earlier attempt), whereas Safari tolerates it — which is exactly why
			// this surfaced as "works in Safari, fails in Chrome/Firefox". Drop a
			// stale subscription first so the new one always takes.
			let existing = await reg.pushManager.getSubscription();
			if (existing && !sameAppServerKey(existing, appServerKey)) {
				await existing.unsubscribe().catch(() => {});
				existing = null;
			}
			sub =
				existing ??
				(await reg.pushManager.subscribe({
					userVisibleOnly: true,
					applicationServerKey: appServerKey
				}));
		} catch (err) {
			// Surface the real reason (bad/again key, blocked, insecure context)
			// instead of failing mute — the settings toast only says "couldn't".
			console.error('[pendi] Web Push subscribe failed:', err);
			return false;
		}

		const json = sub.toJSON();
		if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false;
		await api.registerDevice({
			transport: 'webpush',
			platform: 'web',
			subscription: {
				endpoint: json.endpoint,
				p256dh: json.keys.p256dh,
				auth: json.keys.auth
			}
		});
		this.webEnabled = true;
		return true;
	}

	/** Unsubscribe this browser from Web Push. */
	async disableWebPush(): Promise<void> {
		if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
		const reg = await navigator.serviceWorker.getRegistration();
		const sub = await reg?.pushManager.getSubscription();
		if (sub) {
			await api.unregisterDevice({ endpoint: sub.endpoint }).catch(() => {});
			await sub.unsubscribe();
		}
		this.webEnabled = false;
	}

	/** Sync `webEnabled` with the actual subscription state (for settings load). */
	async refreshWebState(): Promise<void> {
		if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
			this.webEnabled = false;
			return;
		}
		const reg = await navigator.serviceWorker.getRegistration();
		const sub = await reg?.pushManager.getSubscription();
		this.webEnabled = !!sub;
	}
}

export const notifications = new Notifications();

/** Whether an existing subscription was created with this VAPID key (so we can
 *  reuse it) — else it's stale and must be replaced (Chrome/Firefox reject a
 *  re-subscribe with a different applicationServerKey). */
function sameAppServerKey(sub: PushSubscription, key: Uint8Array): boolean {
	const existing = sub.options?.applicationServerKey;
	if (!existing) return false;
	const a = new Uint8Array(existing);
	if (a.length !== key.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== key[i]) return false;
	return true;
}

/** Decode a base64url VAPID public key to the bytes PushManager wants. */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
	const padding = '='.repeat((4 - (base64.length % 4)) % 4);
	const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
	const raw = atob(normalized);
	// Allocate over an explicit ArrayBuffer so the result is a
	// Uint8Array<ArrayBuffer> (a valid BufferSource for applicationServerKey).
	const out = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}

/**
 * Map a native push's data bag to an in-app route to open on tap. This is the
 * native mirror of the web service worker's `deepLinkPath`
 * (`apps/pendi/web/static/service-worker.js`) — keep the two in sync. Message
 * pushes open the exact conversation (circle thread or friend DM); requests and
 * story rings surface on the chat list. Returns null when there's nothing
 * specific to open (don't yank the user off their current view).
 */
function deepLinkForPush(data?: Record<string, string>): string | null {
	if (!data) return null;
	if (data.kind === 'message') {
		if (data.circleId) return `/social/c/${data.circleId}`;
		const convo = data.conversationId ?? '';
		if (convo.startsWith('dm:')) return data.actorId ? `/social/f/${data.actorId}` : '/social';
		if (convo.startsWith('ai:')) return '/life';
		return '/social';
	}
	switch (data.kind) {
		case 'friendRequest':
		case 'friendAccepted':
		case 'circleInvite':
		case 'story':
			return '/social';
		default:
			return null;
	}
}
