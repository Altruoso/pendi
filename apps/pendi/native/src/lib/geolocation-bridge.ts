import { isTauri } from '@tauri-apps/api/core';
import type { GeolocationBridge, GeoPermission } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * The mobile implementation of app-core's GeolocationBridge: a thin
 * passthrough to the official tauri-plugin-geolocation (foreground-only,
 * When-In-Use). Resolves undefined off mobile so the compile-time IS_MOBILE
 * check dead-code-eliminates the plugin import from desktop builds (the
 * health-bridge pattern).
 */
export async function nativeGeolocationBridge(): Promise<GeolocationBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const g = await import('@tauri-apps/plugin-geolocation');
	const toPerm = (state: string): GeoPermission =>
		state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt';
	return {
		checkPermission: async () => toPerm((await g.checkPermissions()).location),
		requestPermission: async () => toPerm((await g.requestPermissions(['location'])).location),
		getCurrentPosition: async (opts) => {
			try {
				const p = await g.getCurrentPosition({
					enableHighAccuracy: opts?.highAccuracy ?? true,
					timeout: opts?.timeoutMs ?? 10_000,
					maximumAge: opts?.maximumAgeMs ?? 60_000
				});
				return {
					lat: p.coords.latitude,
					lon: p.coords.longitude,
					accuracyM: p.coords.accuracy ?? undefined,
					at: p.timestamp
				};
			} catch {
				// Timeout, denial, airplane mode… — "couldn't tell" is an answer
				// the arrival store degrades from, never an exception path.
				return null;
			}
		}
	};
}
