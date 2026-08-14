/**
 * One-shot device position, for the surfaces that ask "where am I right now".
 *
 * Today that is the Weather tile's "Current location" page. This module owns the
 * POLICY — one shot, cached, coarse, forgettable — and nothing about how a
 * platform actually answers, which is {@link GeoBridge}'s job.
 *
 * The rules the policy is:
 *
 *  - **ASKED FOR, never ambient.** There is no watch, no polling and nothing on
 *    startup. A fix is taken because someone pressed something, which is also
 *    what keeps the permission prompt attached to an action they can see the
 *    reason for.
 *  - **A failure is an answer.** Denial, timeout, airplane mode and a platform
 *    that cannot locate all resolve to `null`, never a rejection. Every caller
 *    has a "couldn't tell" state already, and none should need a try/catch to
 *    reach it.
 *  - **Coarse on purpose.** A city is the unit of a weather reading; the precise
 *    fix costs battery and a GPS wake for resolution nothing here uses.
 *  - **Held in memory only.** Closing the app forgets where you were, which is
 *    the right default for something nobody asked us to remember.
 *
 * WHY THE BRIDGE, rather than reaching for `navigator.geolocation` here.
 * `navigator.geolocation` EXISTS inside WKWebView and Android's WebView whether
 * or not the shell has wired anything to answer it — so feature-detecting the
 * browser API offers the affordance on a phone and then hangs until it times
 * out. Presence of the bridge is the signal instead, the same way `runtime.health`
 * and `runtime.iap` work: the web shell injects the browser-backed one, and a
 * shell that cannot locate injects nothing, so the UI is never offered.
 */

import { runtime } from './runtime.js';

export interface DevicePosition {
	lat: number;
	lon: number;
	/** Epoch ms of the FIX itself, not of the ask — a cached position has to be
	 *  able to age out, and only the fix's own time can say when. */
	at: number;
	/** Reported accuracy radius in metres, when the platform gives one. */
	accuracyM?: number;
}

/** What a shell provides to make locating possible at all. Deliberately one
 *  method: no watching, no background, nothing this app has a use for. */
export interface GeoBridge {
	/** One position read. `null` for denial, timeout or unavailability — never a
	 *  rejection, because "couldn't tell" is an answer the callers already hold a
	 *  state for. */
	getCurrentPosition(opts?: {
		timeoutMs?: number;
		maximumAgeMs?: number;
		highAccuracy?: boolean;
	}): Promise<DevicePosition | null>;
}

/** How long a fix stays good enough to reuse. Long enough that paging back and
 *  forth across a weather tile is one lookup; short enough that a bus ride does
 *  not leave you reading the weather you woke up in. */
const FRESH_MS = 15 * 60 * 1000;
/** A fix that has not arrived in this long is not coming. Ten seconds is about
 *  as long as anyone waits after pressing something before deciding it broke. */
const TIMEOUT_MS = 10_000;

let cached: DevicePosition | null = null;
/** The read in flight, so two surfaces asking at once share one prompt and one
 *  lookup rather than racing two. */
let inFlight: Promise<DevicePosition | null> | null = null;

/** Can this build locate at all? Callers hide the affordance rather than
 *  offering one that can only fail. */
export function canLocate(): boolean {
	return !!runtime.geo();
}

/**
 * The device's position, from cache while it is fresh.
 *
 * `force` skips the cache — what the weather tile's refresh does, and the only
 * way to ask again inside the freshness window.
 */
export function devicePosition(opts: { force?: boolean } = {}): Promise<DevicePosition | null> {
	const bridge = runtime.geo();
	if (!bridge) return Promise.resolve(null);
	if (!opts.force && cached && Date.now() - cached.at < FRESH_MS) {
		return Promise.resolve(cached);
	}
	if (inFlight) return inFlight;
	inFlight = bridge
		.getCurrentPosition({
			timeoutMs: TIMEOUT_MS,
			maximumAgeMs: opts.force ? 0 : FRESH_MS,
			highAccuracy: false
		})
		.then((fix: DevicePosition | null) => {
			// A momentary failure must not blank a page that was working: the LAST
			// GOOD fix beats nothing, and it carries its own `at` so it can still age
			// out on the next ask.
			if (fix) cached = fix;
			return cached;
		})
		.catch(() => cached)
		.finally(() => {
			inFlight = null;
		});
	// `inFlight` is nulled by the `finally` above the moment the read settles, so
	// hold the promise rather than re-reading the field to return it.
	const pending = inFlight;
	return pending;
}

/** Drop the held fix. For sign-out, where nothing about the previous person
 *  should survive into the next session. */
export function forgetDevicePosition(): void {
	cached = null;
}

/**
 * The browser-backed bridge, for shells whose webview really does answer
 * `navigator.geolocation` — the web app.
 *
 * Exported rather than installed here so that using it is a SHELL's decision:
 * the native shells must not get it by default, since their webviews expose the
 * API and then never call back.
 */
export function browserGeoBridge(): GeoBridge | undefined {
	if (typeof navigator === 'undefined' || !navigator.geolocation) return undefined;
	return {
		getCurrentPosition: (opts) =>
			new Promise<DevicePosition | null>((resolve) => {
				navigator.geolocation.getCurrentPosition(
					(p) =>
						resolve({
							lat: p.coords.latitude,
							lon: p.coords.longitude,
							at: p.timestamp,
							accuracyM: p.coords.accuracy ?? undefined
						}),
					// Denied, position unavailable, timed out. All three are answers.
					() => resolve(null),
					{
						enableHighAccuracy: opts?.highAccuracy ?? false,
						timeout: opts?.timeoutMs ?? TIMEOUT_MS,
						maximumAge: opts?.maximumAgeMs ?? FRESH_MS
					}
				);
			})
	};
}
