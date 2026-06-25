import { initRuntime, createRemoteApi, resetApi, type PendiApi } from '@pendi/app-core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { conn } from './conn.svelte';
import { nativeFetch } from './native-fetch';
import { nativeHealthBridge } from './health-bridge';
import { nativeLockBridge } from './lock-bridge';
import { nativeSttBridge } from './stt-bridge';
import { nativeNavBridge } from './native-nav';
import { nativeNotificationsBridge } from './notifications-bridge';
import { DEFAULT_API_URL } from './api';

let localApi: PendiApi | null = null;

/**
 * Wire the shared app (@pendi/app-core) to this shell: runtime-configurable
 * API URL, token in the Tauri-persisted connection store, plugin-http fetch,
 * the mobile health bridge, and — the native specialty — the
 * embedded-database api for local profiles.
 */
export async function initNativeRuntime(): Promise<void> {
	const f = await nativeFetch(); // resolve the async plugin import once
	const healthBridge = await nativeHealthBridge(); // undefined off mobile
	const navBridge = await nativeNavBridge(); // undefined off iOS/macOS
	const lockBridge = nativeLockBridge(); // undefined off mobile
	const sttBridge = await nativeSttBridge(); // undefined off mobile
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
		// OAuth runs in the system browser (the webview can't navigate to an
		// external site), returning via the pendi:// deep link.
		openExternal: (url) => openUrl(url),
		health: healthBridge,
		nativeNav: navBridge,
		lock: lockBridge,
		stt: sttBridge,
		notifications: notificationsBridge,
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
			health: healthBridge,
			lock: lockBridge,
			stt: sttBridge,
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
