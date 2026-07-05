import { isTauri } from '@tauri-apps/api/core';
import type { IapBridge } from '@pendi/app-core';
import { IS_MOBILE } from './platform';

/**
 * The mobile implementation of app-core's IapBridge: a thin passthrough to
 * tauri-plugin-purchases (StoreKit 2 on iOS; Android rejects until Play
 * Billing lands with #99). Resolves undefined on desktop/browser so the
 * compile-time IS_MOBILE check dead-code-eliminates the plugin import from
 * desktop builds (same pattern as health-bridge).
 *
 * This bridge only talks to the store. Entitlement is the server's: after a
 * purchase/restore, callers hand the JWS to `POST /billing/iap/validate` and
 * re-derive state from `GET /subscription` (#97) — nothing here grants AI.
 */
export async function nativeIapBridge(): Promise<IapBridge | undefined> {
	if (!IS_MOBILE || !isTauri()) return undefined;
	const p = await import('@spicavi/tauri-plugin-purchases');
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
}
