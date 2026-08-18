import { toast } from 'svelte-sonner';
import { goto } from '$app/navigation';
import { api } from './api.js';
import { runtime } from './runtime.js';

const serverBacked = () => {
	const mode = runtime.mode();
	return mode === 'hosted' || mode === 'self-hosted';
};

const SW_URL = '/service-worker.js';

/** Honest result of a native push registration attempt, so the settings UI can
 *  say what actually happened instead of assuming success. */
export type PushRegisterOutcome = 'registered' | 'denied' | 'unsupported' | 'error';

/** localStorage key remembering that the user turned native push ON from
 *  settings. The bridge has no permission-state query, so this stored opt-in is
 *  the only signal that the OS prompt was already answered — login auto-
 *  registration keys off it and never shows a first-time prompt. */
const PUSH_PREF_KEY = 'pendi_push_enabled';

function readPushPref(): boolean {
	if (typeof localStorage === 'undefined') return false;
	try {
		return localStorage.getItem(PUSH_PREF_KEY) === '1';
	} catch {
		return false;
	}
}

function writePushPref(on: boolean): void {
	if (typeof localStorage === 'undefined') return;
	try {
		if (on) localStorage.setItem(PUSH_PREF_KEY, '1');
		else localStorage.removeItem(PUSH_PREF_KEY);
	} catch {
		/* blocked storage just means no auto-registration next launch */
	}
}

/**
 * Owns push registration for both transports:
 *  - native (mobile): FCM/APNs token via the native bridge — opt-in via the
 *    settings toggle; after that, re-registered quietly on login.
 *  - web: Web Push (VAPID + service worker), strictly opt-in via a settings
 *    toggle — never prompted on load.
 * On standalone (on-device) there's no server to push from, so everything is a
 * no-op.
 */
class Notifications {
	/** Whether a Web Push subscription is currently active (reactive for settings). */
	webEnabled = $state(false);
	/** Whether native push is on for this device (reactive for settings).
	 *  Seeded from the stored opt-in; confirmed by each registration outcome. */
	nativeEnabled = $state(readPushPref());

	#foregroundUnsub: (() => void) | null = null;
	#tapUnsub: (() => void) | null = null;
	#nativeToken: string | null = null;

	/** Native re-registration after auth. Only runs when the user already turned
	 *  push on in settings (the stored opt-in) — a first login never triggers the
	 *  OS permission prompt out of nowhere. No-op on web/desktop/on-device. */
	async registerIfEnabled(): Promise<void> {
		if (!this.nativeEnabled) return;
		await this.enableNativePush();
	}

	/** Turn native push ON for this device — the explicit settings action (this
	 *  is where the OS permission prompt may appear). Returns what actually
	 *  happened so the UI can be honest about it. */
	async enableNativePush(): Promise<PushRegisterOutcome> {
		if (!serverBacked()) return 'unsupported';
		const native = runtime.notifications();
		if (!native) return 'unsupported'; // web uses opt-in enableWebPush(); desktop has none
		try {
			if (!(await native.requestPermission())) {
				// The OS said no (denied prompt, or turned off in system settings).
				// Drop the opt-in so login stops retrying until the user re-enables.
				this.nativeEnabled = false;
				writePushPref(false);
				return 'denied';
			}
			const reg = await native.registerForPush();
			if (!reg) return 'error';
			this.#nativeToken = reg.token;
			await api.registerDevice({
				transport: reg.platform === 'ios' ? 'apns' : 'fcm',
				platform: reg.platform,
				token: reg.token,
				timezone: deviceTimezone()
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
			this.nativeEnabled = true;
			writePushPref(true);
			return 'registered';
		} catch {
			// Transient failure — keep the stored opt-in so a later login retries.
			return 'error';
		}
	}

	/** Turn native push OFF for this device: drop the token, the listeners, and
	 *  the stored opt-in (so login stops re-registering). */
	async disableNativePush(): Promise<void> {
		this.nativeEnabled = false;
		writePushPref(false);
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
			},
			timezone: deviceTimezone()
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

/** This device's IANA zone. Sent with every registration so the server can tell
 *  what time it is for this user: the profile location only carries a `timezone`
 *  on the Open-Meteo geocoding path, so time-of-day sensitive sends (the release
 *  roll-up) would otherwise be flying blind for most accounts. */
function deviceTimezone(): string | undefined {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
	} catch {
		return undefined;
	}
}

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
 * `/?d=<date>&w=your-day&focus=<uid>` — the day surface, opened on the block.
 * Degrades a step at a time: no uid → just the day, no date → today's day.
 *
 * Built by hand rather than with URLSearchParams: this is a pure string helper
 * outside any reactive graph, and the lint rule that would push it to
 * SvelteURLSearchParams is about reactivity it does not need.
 */
function planBlockPath(data: Record<string, string>): string {
	const parts: string[] = [];
	if (/^\d{4}-\d{2}-\d{2}$/.test(data.date ?? '')) parts.push(`d=${data.date}`);
	parts.push('w=your-day');
	if (data.entityId) parts.push(`focus=${encodeURIComponent(data.entityId)}`);
	return `/?${parts.join('&')}`;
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
		case 'project':
			// The projects page selects a project by `?p=`, not a path segment.
			return data.projectId ? `/projects?p=${data.projectId}` : '/projects';
		case 'planTogether':
			// A circle hangout opens its circle; a meetup between two people has
			// no page of its own, so it lands on the social surface that lists it.
			return data.circleId ? `/social/c/${data.circleId}` : '/social';
		case 'reminder':
			return '/todos';
		case 'mediaRelease':
			// Land on Life › You, where the Playlist + Continue rail live.
			return '/life?tab=you';
		case 'planBlock':
			// Land ON the block: the Your-day surface for its date, scrolled and
			// pulsed to the block itself. Mirrors the projects tab's deep link.
			return planBlockPath(data);
		case 'rhythmNudge':
			// Rhythms are listed and edited on Life › You, and no page exists for one
			// on its own — so no id is read here even when one travelled.
			return '/life?tab=you';
		case 'comparison':
			// Open the comparison the notice is about. Without an id there is no
			// page to open, so fall back to the surface that lists them.
			return data.entityId ? `/social/compare/${data.entityId}` : '/social';
		case 'mediaComparison':
			// The watching-together twin, and a DIFFERENT route on purpose: this id
			// names a media comparison, which `/social/compare` would resolve against
			// the tracker table. Same optional-id guard as its neighbour — the set of
			// publishers grows without this router being told.
			return data.entityId ? `/social/watch/${data.entityId}` : '/social';
		default:
			return null;
	}
}
