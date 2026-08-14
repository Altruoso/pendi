/**
 * One-shot device position, for the surfaces that ask "where am I right now".
 *
 * Today that is the Weather tile's "Current location" page. The contract is
 * deliberately the smallest one that can serve it:
 *
 *  - **ASKED FOR, never ambient.** There is no watch, no polling and nothing on
 *    startup. A fix is taken because someone pressed something, which is also
 *    what keeps the browser's permission prompt attached to an action they can
 *    see the reason for.
 *  - **A failure is an answer.** Denial, timeout, airplane mode and a browser
 *    with no geolocation at all resolve to `null`, never a rejection. Every
 *    caller has a "couldn't tell" state already, and none of them should have to
 *    hold a try/catch to reach it.
 *  - **Coarse on purpose.** `enableHighAccuracy` is off: a city is the unit of a
 *    weather reading, and the precise fix costs battery and a GPS wake for
 *    resolution nothing here uses.
 *
 * The cached fix is process-local and never persisted — closing the app forgets
 * where you were, which is the right default for something nobody asked us to
 * remember.
 *
 * NATIVE. The Tauri shells will answer this through the geolocation bridge
 * rather than `navigator`, whose behaviour inside a WKWebView/Android WebView is
 * not something to assume. This module is the seam for that: the app decides
 * which implementation to hand to the widget layer, and the callers never learn
 * which one answered.
 */

export interface DevicePosition {
	lat: number;
	lon: number;
	/** Epoch ms of the FIX itself, not of the ask — a cached position has to be
	 *  able to age out, and only the fix's own time can say when. */
	at: number;
	/** Reported accuracy radius in metres, when the platform gives one. */
	accuracyM?: number;
}

/** How long a fix stays good enough to reuse. Long enough that paging back and
 *  forth across a weather tile is one lookup; short enough that a bus ride does
 *  not leave you reading the weather you woke up in. */
const FRESH_MS = 15 * 60 * 1000;
/** A fix that has not arrived in this long is not coming. Ten seconds is the
 *  span a person will wait after pressing something before deciding it is
 *  broken. */
const TIMEOUT_MS = 10_000;

let cached: DevicePosition | null = null;
/** The read in flight, so two surfaces asking at once share one prompt and one
 *  lookup rather than racing two. */
let inFlight: Promise<DevicePosition | null> | null = null;

/** Can this platform answer at all? Callers hide the affordance rather than
 *  offering one that can only fail — a browser with no geolocation, a webview
 *  that does not implement it, SSR. */
export function canLocate(): boolean {
	return typeof navigator !== 'undefined' && !!navigator.geolocation;
}

/**
 * The device's position, from cache when it is fresh.
 *
 * `force` skips the cache — what the tile's refresh does, and the only way to
 * ask again inside the freshness window.
 */
export function devicePosition(opts: { force?: boolean } = {}): Promise<DevicePosition | null> {
	if (!canLocate()) return Promise.resolve(null);
	if (!opts.force && cached && Date.now() - cached.at < FRESH_MS) {
		return Promise.resolve(cached);
	}
	if (inFlight) return inFlight;
	inFlight = new Promise<DevicePosition | null>((resolve) => {
		navigator.geolocation.getCurrentPosition(
			(p) => {
				cached = {
					lat: p.coords.latitude,
					lon: p.coords.longitude,
					at: p.timestamp,
					accuracyM: p.coords.accuracy ?? undefined
				};
				resolve(cached);
			},
			() => {
				// Denied, unavailable, timed out. The LAST GOOD fix still beats
				// nothing — a permission that was granted a minute ago and a
				// momentary failure to get a new reading should not blank a page
				// that was working.
				resolve(cached);
			},
			{ enableHighAccuracy: false, timeout: TIMEOUT_MS, maximumAge: FRESH_MS }
		);
	}).finally(() => {
		inFlight = null;
	}) as Promise<DevicePosition | null>;
	return inFlight;
}

/** Drop the held fix. For sign-out, where nothing about the previous person
 *  should survive into the next session. */
export function forgetDevicePosition(): void {
	cached = null;
}
