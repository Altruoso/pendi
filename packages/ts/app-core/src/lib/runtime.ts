import { installFormVoice, type ConnectivityMode, type TreeSpec } from '@pendi/types';
import type { PendiApi } from './api.js';
import type { HealthBridge } from './health-bridge.js';
import type { IapBridge } from './iap-bridge.js';
import type { NativeNavBridge } from './native-nav.js';
import type { LockBridge } from './lock-bridge.js';
import type { SttBridge } from './stt-bridge.js';
import type { ShareBridge } from './share-bridge.js';
import type { NotificationsBridge } from './notifications-bridge.js';
import { registerNativeSheet } from '@pendi/ui/native-sheet';
import { accentHex } from './accent.js';

/**
 * The platform seam: everything that differs between the web shell and the
 * native (Tauri) shell lives behind this one interface. Each optional member's
 * ABSENCE is meaningful — see its own line.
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
	/** Separate from {@link fetchImpl} because the WebView's own `fetch` is
	 *  CORS-bound and the API client's allowlist does not cover a storage host:
	 *  the native shell routes this through the Tauri HTTP plugin instead. */
	assetBytes?(url: string): Promise<ArrayBuffer>;
	onAuthInvalid?(): void;
	/** Undefined on web, where external links navigate the current tab. */
	openExternal?(url: string): Promise<void> | void;
	/** Native OAuth presentation. Absent falls back to openExternal or web navigation. */
	openAuth?(url: string): Promise<void> | void;
	/** THE single communications layer: the remote client by default, the native
	 *  shell's embedded-store adapter for a local profile. Call `resetApi()` after
	 *  changing what this returns. */
	createApi?(): PendiApi;
	/** Wipes the embedded database and the local-profile markers, returning the
	 *  shell to a fresh /welcome. Undefined on web/hosted: no local data to wipe. */
	wipeLocal?(): Promise<void>;
	/** HealthKit / Health Connect. Undefined off mobile, and the health UI hides. */
	health?: HealthBridge;
	/** StoreKit 2 / Play Billing. Its PRESENCE is the provider-selection signal
	 *  (#97) — present → store IAP, absent → web checkout — though entitlement
	 *  still always comes from the server. */
	iap?: IapBridge;
	/** The Liquid Glass tab bar. Undefined off iOS/macOS, and the shared HTML nav
	 *  pill renders instead. */
	nativeNav?: NativeNavBridge;
	/** Undefined off mobile, and app lock shows as unavailable. */
	lock?: LockBridge;
	/** Undefined off mobile, and dictation uses the browser Web Speech API. */
	stt?: SttBridge;
	/** FCM/APNs token registration. Undefined off mobile; web uses Web Push. */
	notifications?: NotificationsBridge;
	/** The OS share sheet, and by its PRESENCE the mobile-native signal shared code
	 *  reads to show the "Invite to Pendi" action. */
	share?: ShareBridge;
	/**
	 * Mobile-only hand-off of the Tree Studio to the hosted web portal, because
	 * FloraSynth cannot run on iOS or Android at all: the vendored library ships
	 * desktop binaries only, and mobile webviews lack the cross-origin-isolated
	 * wasm the studio needs. Its PRESENCE is the "intercept the studio" signal —
	 * when defined, {@link openTreeStudio} delegates to it entirely.
	 */
	openTreeStudioExternal?(opts?: { spec?: TreeSpec }): Promise<void> | void;
}

/** Base64 and percent-encoded alike. */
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

/** The native shell overrides the HTTP path with the CORS-bypassing plugin. */
const defaultAssetBytes = async (url: string): Promise<ArrayBuffer> => {
	if (url.startsWith('data:')) return dataUrlToBytes(url);
	const res = await globalThis.fetch(url);
	if (!res.ok) throw new Error(`asset fetch ${res.status} for ${url}`);
	return res.arrayBuffer();
};

const TOKEN_KEY = 'pendi_token';
let memToken: string | undefined =
	typeof localStorage !== 'undefined' ? (localStorage.getItem(TOKEN_KEY) ?? undefined) : undefined;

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

/** Call from the app shell's root layout, before any page mounts. Unset fields
 *  keep their defaults. */
export function initRuntime(rt: Partial<AppRuntime> & Pick<AppRuntime, 'apiUrl'>): void {
	current = { ...current, ...rt };
	// Here rather than in `@pendi/types`' module scope because the API parses the
	// SAME schemas and wants zod's own operator and bound in its logs: the client
	// asks for Pendi's voice, and the server never does. Idempotent, so the native
	// shell may re-init when its connection changes.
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
	openExternal: (): AppRuntime['openExternal'] => current.openExternal,
	openAuth: (): AppRuntime['openAuth'] => current.openAuth ?? current.openExternal,
	createApi: (): PendiApi | undefined => current.createApi?.(),
	wipeLocal: (): AppRuntime['wipeLocal'] => current.wipeLocal,
	health: (): HealthBridge | undefined => current.health,
	/** Absent routes billing to the web checkout (#97). */
	iap: (): IapBridge | undefined => current.iap,
	nativeNav: (): NativeNavBridge | undefined => current.nativeNav,
	lock: (): LockBridge | undefined => current.lock,
	stt: (): SttBridge | undefined => current.stt,
	notifications: (): NotificationsBridge | undefined => current.notifications,
	share: (): ShareBridge | undefined => current.share,
	openTreeStudioExternal: (): AppRuntime['openTreeStudioExternal'] => current.openTreeStudioExternal
};

// Lazy getters, so the sheet seam always reads the CURRENT runtime even though it
// is configured — and on native re-configured — after this module loads.
registerNativeSheet({ bridge: () => current.nativeNav, tint: () => accentHex() });
