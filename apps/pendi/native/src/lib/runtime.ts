import { initRuntime, createRemoteApi, resetApi, type PendiApi } from '@pendi/app-core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { fetch as tauriHttpFetch } from '@tauri-apps/plugin-http';
import { conn } from './conn.svelte';
import { nativeFetch } from './native-fetch';
import { nativeGeolocationBridge } from './geolocation-bridge';
import { nativeHealthBridge } from './health-bridge';
import { nativeIapBridge } from './iap-bridge';
import { nativeLockBridge } from './lock-bridge';
import { nativeSttBridge } from './stt-bridge';
import { nativeShareBridge } from './share-bridge';
import { nativeNavBridge } from './native-nav';
import { nativeNotificationsBridge } from './notifications-bridge';
import { DEFAULT_API_URL } from './api';
import { IS_MOBILE } from './platform';
import { treeStudioHandoff } from './tree-handoff';

let localApi: PendiApi | null = null;

/**
 * Fetch a binary asset's bytes via the Tauri HTTP plugin so cross-origin reads
 * (a presigned object-store blob — e.g. a baked tree) aren't blocked by the
 * WebView's CORS, which the storage host doesn't grant. `data:` blobs (on-device
 * mode) are decoded inline, avoiding a WebView round-trip on a huge data URL.
 */
async function nativeAssetBytes(url: string): Promise<ArrayBuffer> {
	if (url.startsWith('data:')) {
		const comma = url.indexOf(',');
		const data = url.slice(comma + 1);
		if (/;base64/i.test(url.slice(0, comma))) {
			const bin = atob(data);
			const bytes = new Uint8Array(bin.length);
			for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
			return bytes.buffer as ArrayBuffer;
		}
		return new TextEncoder().encode(decodeURIComponent(data)).buffer as ArrayBuffer;
	}
	const res = await tauriHttpFetch(url);
	if (!res.ok) throw new Error(`asset fetch ${res.status} for ${url}`);
	return res.arrayBuffer();
}

/**
 * Wire the shared app (@pendi/app-core) to this shell: runtime-configurable
 * API URL, token in the Tauri-persisted connection store, plugin-http fetch,
 * the mobile health bridge, and — the native specialty — the
 * embedded-database api for local profiles.
 */
export async function initNativeRuntime(): Promise<void> {
	const f = await nativeFetch(); // resolve the async plugin import once
	const healthBridge = await nativeHealthBridge(); // undefined off mobile
	const geolocationBridge = await nativeGeolocationBridge(); // undefined off mobile
	const iapBridge = await nativeIapBridge(); // undefined off mobile
	const navBridge = await nativeNavBridge(); // undefined off iOS/macOS
	const lockBridge = nativeLockBridge(); // undefined off mobile
	const sttBridge = await nativeSttBridge(); // undefined off mobile
	const shareBridge = await nativeShareBridge(); // undefined off mobile
	const notificationsBridge = await nativeNotificationsBridge(); // undefined off mobile

	initRuntime({
		apiUrl: () => conn.apiUrl || DEFAULT_API_URL,
		mode: () =>
			conn.mode === 'custom' ? 'self-hosted' : conn.mode === 'local' ? 'on-device' : 'hosted',
		token: {
			get: () => conn.token,
			set: (v) => conn.setToken(v),
			// The shared auth store clears the token on logout/invalid session;
			// resetting the connection funnels the shell back to /welcome.
			clear: () => void conn.reset()
		},
		fetchImpl: () => f,
		assetBytes: nativeAssetBytes,
		// OAuth runs in the system browser (the webview can't navigate to an
		// external site), returning via the pendi:// deep link.
		openExternal: (url) => openUrl(url),
		// Mobile can't run the FloraSynth engine (the vendored library ships only
		// desktop binaries — a macOS dylib + a Linux/glibc .so, neither loadable on
		// iOS or Android), so growing a tree hands off to the hosted web studio
		// (logged in) instead of the broken inline studio. Only wired on mobile —
		// desktop keeps the native FFI studio. Persists through the local-mode
		// re-init below (initRuntime merges).
		openTreeStudioExternal: IS_MOBILE ? treeStudioHandoff : undefined,
		health: healthBridge,
		geolocation: geolocationBridge,
		iap: iapBridge,
		nativeNav: navBridge,
		lock: lockBridge,
		stt: sttBridge,
		share: shareBridge,
		notifications: notificationsBridge,
		// Local "delete everything on this device": wipe the embedded db + forget
		// the profile markers, then re-resolve the api. Set on the base config so
		// it survives the local-mode re-init merge below.
		wipeLocal: async () => {
			const { wipeLocalData } = await import('./local/local-api');
			await wipeLocalData();
			await conn.clearLocalProfile();
			resetApi();
		},
		createApi: () => {
			if (conn.mode === 'local') {
				throw new Error('local api must be set before use'); // replaced below
			}
			return createRemoteApi();
		}
	});

	// Local mode boots the embedded database up front so the api factory can
	// stay synchronous (the runtime contract): pre-build the adapter here.
	if (conn.mode === 'local') {
		const { makeLocalApi } = await import('./local/local-api');
		localApi = await makeLocalApi(f);
		initRuntime({
			apiUrl: () => conn.apiUrl || DEFAULT_API_URL,
			mode: () => 'on-device',
			token: {
				get: () => conn.token,
				set: (v) => conn.setToken(v),
				clear: () => void conn.reset()
			},
			fetchImpl: () => f,
			assetBytes: nativeAssetBytes,
			health: healthBridge,
			// Wired in BOTH init blocks: this local-mode re-init re-lists every
			// bridge, and omitting one here silently drops it in on-device mode.
			geolocation: geolocationBridge,
			iap: iapBridge,
			lock: lockBridge,
			stt: sttBridge,
			share: shareBridge,
			notifications: notificationsBridge,
			createApi: () => localApi!
		});
	}
}

/** Call after conn.mode/apiUrl changes (login, server switch, local start). */
export async function reconfigureApi(): Promise<void> {
	await initNativeRuntime();
	resetApi();
}
