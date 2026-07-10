import { isTauri } from '@tauri-apps/api/core';
import type { IapBridge, IapSupportStatus } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * The mobile implementation of app-core's IapBridge: a thin passthrough to
 * tauri-plugin-purchases (StoreKit 2 on iOS; Google Play Billing on Android
 * from plugin 0.2 — the published 0.1.x reports unsupported there). Resolves
 * undefined on desktop/browser so the compile-time IS_MOBILE check
 * dead-code-eliminates the plugin import from desktop builds (same pattern
 * as health-bridge).
 *
 * The bridge is ALWAYS present on mobile — its presence is the store-client
 * signal (#97) that keeps external (Dodo) checkout out of store builds, so a
 * broken/missing plugin must never make it undefined. Instead the import and
 * an isSupported probe run here, at init: any failure yields an honest stub
 * that reports `{ supported: false, platform: 'unsupported' }`, which
 * app-core's `storeAvailability()` renders as "subscriptions aren't available
 * in this version yet" (never a web-checkout fallback, never a retry lie).
 *
 * This bridge only talks to the store. Entitlement is the server's: after a
 * purchase/restore, callers hand the JWS to `POST /billing/iap/validate` and
 * re-derive state from `GET /subscription` (#97) — nothing here grants AI.
 */
export async function nativeIapBridge(): Promise<IapBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	try {
		const p = await import('@spicavi/tauri-plugin-purchases');
		// Probe once at init so a plugin whose native half is missing (Android
		// until Play Billing ships) surfaces as one deterministic unsupported
		// state instead of a bridge whose every later call rejects. The probe's
		// RESULT may still be `supported: false` — that flows through honestly.
		await p.isSupported();
		return {
			isSupported: () => p.isSupported(),
			getProducts: (productIds) => p.getProducts(productIds),
			purchase: (productId, options) => p.purchase(productId, options),
			restorePurchases: () => p.restorePurchases(),
			getEntitlements: () => p.getEntitlements(),
			getSubscriptionStatus: (productId) => p.getSubscriptionStatus(productId),
			manageSubscriptions: () => p.manageSubscriptions(),
			onPurchaseUpdated: async (handler) => {
				const listener = await p.onPurchaseUpdated(handler);
				return () => void listener.unregister();
			}
		};
	} catch (e) {
		console.warn('[iap] store bridge unavailable, using stub:', e);
		return stubBridge();
	}
}

/**
 * The no-store stub: keeps the bridge present (store client by construction)
 * while reporting honestly that nothing can be bought here. Read paths resolve
 * empty; the one write path (purchase) rejects — the UI never offers it once
 * `isSupported()` says no.
 */
function stubBridge(): IapBridge {
	const status: IapSupportStatus = {
		supported: false,
		platform: 'unsupported',
		reason: 'store bridge unavailable'
	};
	return {
		isSupported: async () => status,
		getProducts: async () => [],
		purchase: async () => {
			throw new Error("Store purchases aren't available in this version of the app.");
		},
		restorePurchases: async () => [],
		getEntitlements: async () => [],
		getSubscriptionStatus: async (productId) => ({ productId, active: false }),
		manageSubscriptions: async () => undefined,
		onPurchaseUpdated: async () => () => undefined
	};
}
