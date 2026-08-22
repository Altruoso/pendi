import { toast } from 'svelte-sonner';
import { goto } from '$app/navigation';
import { api } from './api.js';
import { runtime } from './runtime.js';

const serverBacked = () => {
	const mode = runtime.mode();
	return mode === 'hosted' || mode === 'self-hosted';
};

const SW_URL = '/service-worker.js';

export type PushRegisterOutcome = 'registered' | 'denied' | 'unsupported' | 'error';

/** localStorage key remembering that the user turned native push ON from settings.
 *  The bridge has no permission-state query, so this stored opt-in is the only
 *  signal that the OS prompt was already answered, and login auto-registration
 *  keys off it rather than showing a first-time prompt. */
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
 * Push registration for both transports — a native FCM/APNs token through the
 * bridge, and Web Push (VAPID + service worker). Both are strictly opt-in from the
 * settings toggle and never prompted on load; native alone re-registers quietly on
 * login. On standalone there is no server to push from, so everything is a no-op.
 */
class Notifications {
	webEnabled = $state(false);
	/** Seeded from the stored opt-in, confirmed by each registration outcome. */
	nativeEnabled = $state(readPushPref());

	#foregroundUnsub: (() => void) | null = null;
	#tapUnsub: (() => void) | null = null;
	#nativeToken: string | null = null;

	/** Native re-registration after auth, gated on the stored opt-in so a first
	 *  login never triggers the OS permission prompt out of nowhere. */
	async registerIfEnabled(): Promise<void> {
		if (!this.nativeEnabled) return;
		await this.enableNativePush();
	}

	/** Turn native push ON for this device — the explicit settings action, and where
	 *  the OS permission prompt may appear. */
	async enableNativePush(): Promise<PushRegisterOutcome> {
		if (!serverBacked()) return 'unsupported';
		const native = runtime.notifications();
		if (!native) return 'unsupported'; // web uses opt-in enableWebPush(); desktop has none
		try {
			if (!(await native.requestPermission())) {
				// The OS said no. Drop the opt-in so login stops retrying until the user
				// turns it back on themselves.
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
				// The native counterpart of the web service worker's notificationclick
				// handler, cold starts included.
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

	/** Turn native push OFF for this device: the token, the listeners, and the
	 *  stored opt-in login re-registers from. */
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
			// Reuse an existing subscription only if it was created with THIS VAPID key.
			// Chrome and Firefox throw `InvalidStateError` on a re-subscribe with a
			// different applicationServerKey — the server's key having changed since an
			// earlier attempt, say — where Safari tolerates it, so a stale one is dropped
			// first and the new subscription always takes.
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
			// The settings toast only says "couldn't", so the real reason — a bad key,
			// blocked, an insecure context — has to come out somewhere.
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

	/** Sync `webEnabled` with the browser's real subscription state. */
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

/** This device's IANA zone, sent with every registration. It is the only thing that
 *  tells the server what time it is for this user: the profile location carries a
 *  `timezone` on the Open-Meteo geocoding path alone, so time-of-day sends would
 *  otherwise be flying blind for most accounts. */
function deviceTimezone(): string | undefined {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
	} catch {
		return undefined;
	}
}

/** Whether an existing subscription was created with THIS VAPID key. Anything else
 *  is stale and must be replaced rather than reused. */
function sameAppServerKey(sub: PushSubscription, key: Uint8Array): boolean {
	const existing = sub.options?.applicationServerKey;
	if (!existing) return false;
	const a = new Uint8Array(existing);
	if (a.length !== key.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== key[i]) return false;
	return true;
}

/** Decode a base64URL VAPID public key to the bytes PushManager wants. */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
	const padding = '='.repeat((4 - (base64.length % 4)) % 4);
	const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
	const raw = atob(normalized);
	// Over an explicit ArrayBuffer, so the result is a `Uint8Array<ArrayBuffer>` —
	// the only spelling `applicationServerKey` accepts as a BufferSource.
	const out = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}

/**
 * `/?d=<date>&w=your-day&focus=<uid>` — the day surface, opened on the block, and
 * degrading a step at a time: no uid → just the day, no date → today's.
 *
 * Built by hand rather than with URLSearchParams, because the lint rule that would
 * push it to SvelteURLSearchParams is about reactivity a pure string helper outside
 * the reactive graph does not need.
 */
function planBlockPath(data: Record<string, string>): string {
	const parts: string[] = [];
	if (/^\d{4}-\d{2}-\d{2}$/.test(data.date ?? '')) parts.push(`d=${data.date}`);
	parts.push('w=your-day');
	if (data.entityId) parts.push(`focus=${encodeURIComponent(data.entityId)}`);
	return `/?${parts.join('&')}`;
}

/**
 * Map a native push's data bag to an in-app route to open on tap — the native
 * mirror of the web service worker's `deepLinkPath`
 * (`apps/pendi/web/static/service-worker.js`), which this has to stay in step with.
 * `null` when there is nothing specific to open, so a tap never yanks the user off
 * the view they were on.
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
			// A meetup between two people has no page of its own, so it lands on the
			// social surface that lists it.
			return data.circleId ? `/social/c/${data.circleId}` : '/social';
		case 'reminder':
			return '/todos';
		case 'mediaRelease':
			// Life › You, where the Playlist and Continue rails live.
			return '/life?tab=you';
		case 'planBlock':
			return planBlockPath(data);
		case 'rhythmNudge':
			// Rhythms are listed and edited on Life › You and no page exists for one on
			// its own, so no id is read here even when one travelled.
			return '/life?tab=you';
		case 'comparison':
			return data.entityId ? `/social/compare/${data.entityId}` : '/social';
		case 'mediaComparison':
			// The watching-together twin, and a DIFFERENT route on purpose: this id names
			// a media comparison, which `/social/compare` would resolve against the
			// tracker table.
			return data.entityId ? `/social/watch/${data.entityId}` : '/social';
		default:
			return null;
	}
}
