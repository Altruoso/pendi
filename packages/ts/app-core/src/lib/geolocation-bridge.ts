/**
 * Native geolocation bridge contract — one-shot When-In-Use position reads
 * for arrival check-ins ("you're at the gym — mark it done?"). The mobile
 * shell implements it over tauri-plugin-geolocation; web/desktop leave it
 * undefined and the arrival UI stays hidden. Deliberately tiny: no watch, no
 * background — v1 is foreground-only by design.
 */

export type GeoPermission = 'granted' | 'denied' | 'prompt';

export interface GeoPosition {
	lat: number;
	lon: number;
	/** Reported accuracy radius in meters, when the platform provides one. */
	accuracyM?: number;
	/** Epoch ms of the FIX itself — cached positions must age out. */
	at: number;
}

export interface GeolocationBridge {
	checkPermission(): Promise<GeoPermission>;
	/** Request When-In-Use permission. A denial is an answer, not an error. */
	requestPermission(): Promise<GeoPermission>;
	/** One position read, or null on timeout/denial/unavailability. */
	getCurrentPosition(opts?: {
		timeoutMs?: number;
		maximumAgeMs?: number;
		highAccuracy?: boolean;
	}): Promise<GeoPosition | null>;
}
