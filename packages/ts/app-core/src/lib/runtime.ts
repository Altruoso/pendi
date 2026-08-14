import { installFormVoice, type ConnectivityMode, type TreeSpec } from '@pendi/types';
import type { PendiApi } from './api.js';
import type { HealthBridge } from './health-bridge.js';
import type { IapBridge } from './iap-bridge.js';
import type { NativeNavBridge } from './native-nav.js';
import type { LockBridge } from './lock-bridge.js';
import type { SttBridge } from './stt-bridge.js';
import type { ShareBridge } from './share-bridge.js';
import type { NotificationsBridge } from './notifications-bridge.js';
import type { GeoBridge } from './device-position.js';
import { registerNativeSheet } from '@pendi/ui/native-sheet';
import { accentHex } from './accent.js';

/**
 * The platform seam. Everything that differs between the web shell and the
 * native (Tauri) shell lives behind this one interface:
 *  - web: apiUrl = build-time PUBLIC_API_URL; token in localStorage; fetch =
 *    window.fetch; api = remote PendiClient.
 *  - native: apiUrl = the runtime-configurable connection store; token in the
 *    Tauri store; fetch = tauri-plugin-http; api = remote client OR the
 *    embedded-database adapter for local profiles.
 */
export interface AppRuntime {
	apiUrl(): string;
	mode(): ConnectivityMode;
	token: {
		get(): string | undefined;
		set(v: string): void;
		clear(): void;
	};
	fetchImpl(): typeof fetch;
	/**
	 * Fetch a (possibly cross-origin) binary asset's bytes — e.g. a baked tree
	 * blob behind a presigned S3 URL. Separate from {@link fetchImpl} because the
	 * WebView's own `fetch` is CORS-bound: the native shell routes this through the
	 * Tauri HTTP plugin so reading bytes off an arbitrary object-store origin works
	 * (the API client's CORS allowlist doesn't cover the storage host). `data:`
	 * URLs are decoded directly (on-device blobs), avoiding a WebView round-trip.
	 */
	assetBytes?(url: string): Promise<ArrayBuffer>;
	/** Called when a stored session turns out to be invalid. */
	onAuthInvalid?(): void;
	/**
	 * Open a URL outside the app's own view. Provided by the native shell (opens
	 * the system browser via the opener plugin) so OAuth runs in a real browser
	 * and returns via a deep link. Left undefined on web, where social sign-in
	 * just navigates the current tab.
	 */
	openExternal?(url: string): Promise<void> | void;
	/**
	 * Centralized api factory — THE single communications layer. Defaults to
	 * the remote PendiClient over apiUrl/token/fetch above; the native shell
	 * returns its embedded-store adapter for local profiles. Call resetApi()
	 * after changing what this returns.
	 */
	createApi?(): PendiApi;
	/**
	 * Erase everything on this device: wipe the embedded database and clear the
	 * local-profile markers so the shell returns to a fresh /welcome. Provided by
	 * the native shell for on-device mode; undefined on web/hosted (there is no
	 * local data to wipe). Backs the local "delete account" action.
	 */
	wipeLocal?(): Promise<void>;
	/**
	 * Native-only health-data bridge (HealthKit / Health Connect). Provided by
	 * the mobile shell; web/desktop leave undefined and health UI stays hidden.
	 */
	health?: HealthBridge;
	/**
	 * Native in-app-purchase bridge (StoreKit 2; Play Billing later). Provided
	 * by the mobile shell; web/desktop leave it undefined. Its PRESENCE is the
	 * provider-selection signal (#97): bridge present → store IAP, absent →
	 * web checkout. Entitlement still always comes from the server.
	 */
	iap?: IapBridge;
	/**
	 * Apple-only native bottom nav (Liquid Glass tab bar). Provided by the
	 * native shell on iOS/macOS; everywhere else it's undefined and the shared
	 * HTML nav pill renders instead.
	 */
	nativeNav?: NativeNavBridge;
	/**
	 * Native biometric app-lock bridge. Provided by the mobile shell; web/desktop
	 * leave it undefined and app lock shows as unavailable.
	 */
	lock?: LockBridge;
	/**
	 * Native speech-to-text bridge for AI-chat dictation. Provided by the mobile
	 * shell (wraps a Tauri STT plugin over SFSpeechRecognizer / SpeechRecognizer);
	 * web/desktop leave it undefined and dictation uses the browser Web Speech API.
	 */
	stt?: SttBridge;
	/**
	 * Native push bridge (FCM/APNs token registration). Provided by the mobile
	 * shell; web uses Web Push instead and desktop leaves it undefined.
	 */
	notifications?: NotificationsBridge;
	/**
	 * Native OS share-sheet bridge. Provided by the mobile shell only; its
	 * PRESENCE is the mobile-native signal shared code uses to show the
	 * "Invite to Pendi" action (web/desktop leave it undefined and hide it).
	 */
	share?: ShareBridge;
	/**
	 * One-shot position reads, for the surfaces that ask "where am I right now"
	 * (today: the Weather tile's "Current location" page).
	 *
	 * NO DEFAULT, and that is the whole point of the slot. `navigator.geolocation`
	 * EXISTS inside WKWebView and Android's WebView whether or not the shell has
	 * wired anything up to answer it, so feature-detecting the browser API would
	 * offer the affordance on a phone and then leave it hanging until it timed
	 * out. Presence is the signal, exactly as it is for {@link health} and
	 * {@link iap}: the web shell injects the browser-backed implementation, and a
	 * shell that cannot locate leaves this undefined so the UI is never offered.
	 */
	geo?: GeoBridge;
	/**
	 * Mobile-only override for opening the Tree Studio. The FloraSynth engine
	 * can't run on iOS or Android (the vendored library ships only desktop
	 * binaries, and mobile webviews lack the cross-origin-isolated wasm the studio
	 * needs), so instead of navigating to the (broken) inline studio the native
	 * shell provides this to hand off to the hosted web portal — opening the
	 * system browser already logged in (one-time-token) on the studio, where the
	 * tree is grown and saved server-side, then synced back. Its PRESENCE is the
	 * "intercept the studio" signal: when defined, {@link openTreeStudio}
	 * delegates to it entirely. Undefined everywhere the inline studio works.
	 */
	openTreeStudioExternal?(opts?: { spec?: TreeSpec }): Promise<void> | void;
}

/** Decode a `data:` URL to its raw bytes (base64 or percent-encoded). */
export function dataUrlToBytes(url: string): ArrayBuffer {
	const comma = url.indexOf(',');
	const meta = url.slice(0, comma);
	const data = url.slice(comma + 1);
	if (/;base64/i.test(meta)) {
		const bin = atob(data);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		return bytes.buffer as ArrayBuffer;
	}
	return new TextEncoder().encode(decodeURIComponent(data)).buffer as ArrayBuffer;
}

/** Default asset fetch: decode `data:`, else the WebView fetch. The native shell
 *  overrides the HTTP path with the CORS-bypassing Tauri plugin. */
const defaultAssetBytes = async (url: string): Promise<ArrayBuffer> => {
	if (url.startsWith('data:')) return dataUrlToBytes(url);
	const res = await globalThis.fetch(url);
	if (!res.ok) throw new Error(`asset fetch ${res.status} for ${url}`);
	return res.arrayBuffer();
};

const TOKEN_KEY = 'pendi_token';
let memToken: string | undefined =
	typeof localStorage !== 'undefined' ? (localStorage.getItem(TOKEN_KEY) ?? undefined) : undefined;

/** Default token store: localStorage (works in browsers and Tauri webviews). */
const localStorageToken: AppRuntime['token'] = {
	get: () => memToken,
	set: (v) => {
		memToken = v;
		if (typeof localStorage !== 'undefined') localStorage.setItem(TOKEN_KEY, v);
	},
	clear: () => {
		memToken = undefined;
		if (typeof localStorage !== 'undefined') localStorage.removeItem(TOKEN_KEY);
	}
};

let current: AppRuntime = {
	apiUrl(): string {
		throw new Error('@pendi/app-core: initRuntime() must run before any API call');
	},
	mode: () => 'hosted',
	token: localStorageToken,
	fetchImpl: () => globalThis.fetch.bind(globalThis),
	assetBytes: defaultAssetBytes
};

/** Configure the runtime — call from the app shell's root layout, at module
 *  scope or before any page mounts. Partial: unset fields keep defaults. */
export function initRuntime(rt: Partial<AppRuntime> & Pick<AppRuntime, 'apiUrl'>): void {
	current = { ...current, ...rt };
	// Client boot is also where the wire schemas learn to answer in Pendi's voice
	// rather than zod's ("Too small: expected number to be >=1" is what somebody
	// who typed -3 into "Every (days)" used to read). Here rather than in
	// `@pendi/types`' module scope because the API parses the SAME schemas and
	// wants the operator and the bound in its logs — so the client asks, and the
	// server never does. Idempotent, and safe to re-call: the native shell
	// re-inits when its connection changes.
	installFormVoice();
}

/** Late-binding facade — modules hold this, never the config object itself. */
export const runtime = {
	apiUrl: () => current.apiUrl(),
	mode: () => current.mode(),
	token: {
		get: () => current.token.get(),
		set: (v: string) => current.token.set(v),
		clear: () => current.token.clear()
	},
	fetchImpl: () => current.fetchImpl(),
	assetBytes: (url: string): Promise<ArrayBuffer> => (current.assetBytes ?? defaultAssetBytes)(url),
	authInvalid: () => current.onAuthInvalid?.(),
	/** The shell's external-URL opener, or undefined on web (uses redirects). */
	openExternal: (): AppRuntime['openExternal'] => current.openExternal,
	createApi: (): PendiApi | undefined => current.createApi?.(),
	/** Erase on-device data (native local mode only), or undefined on web/hosted. */
	wipeLocal: (): AppRuntime['wipeLocal'] => current.wipeLocal,
	health: (): HealthBridge | undefined => current.health,
	/** The shell's position source, or undefined where this build cannot locate —
	 *  its ABSENCE is what hides "Use my current location" (see {@link GeoBridge}). */
	geo: (): GeoBridge | undefined => current.geo,
	/** The native store-IAP bridge, or undefined on web/desktop (its absence
	 *  routes billing to the web checkout instead — see #97). */
	iap: (): IapBridge | undefined => current.iap,
	nativeNav: (): NativeNavBridge | undefined => current.nativeNav,
	lock: (): LockBridge | undefined => current.lock,
	stt: (): SttBridge | undefined => current.stt,
	notifications: (): NotificationsBridge | undefined => current.notifications,
	/** The native share-sheet bridge, or undefined on web/desktop (also the
	 *  mobile-native signal — defined only when running on a phone). */
	share: (): ShareBridge | undefined => current.share,
	/** Mobile-only Tree Studio handoff, or undefined where the inline studio works. */
	openTreeStudioExternal: (): AppRuntime['openTreeStudioExternal'] => current.openTreeStudioExternal
};

// Wire the shared ResponsiveModal's native-sheet seam to this runtime: it presents
// the iOS liquid-glass sheet through `nativeNav` (undefined off iOS, so the modal
// falls back to the web sheet) and tints it with the live accent. Lazy getters, so
// they always read the current runtime even though it's (re)configured after load.
registerNativeSheet({ bridge: () => current.nativeNav, tint: () => accentHex() });
