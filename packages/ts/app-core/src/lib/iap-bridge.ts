/**
 * Native in-app-purchase bridge — a structural mirror of the
 * tauri-plugin-purchases guest API (`@spicavi/tauri-plugin-purchases`),
 * declared here so app-core stays web-safe (zero plugin imports). The native
 * shell provides an implementation on mobile via `initRuntime({ iap })`;
 * web/desktop leave it undefined — its PRESENCE is the "store IAP available"
 * signal (#97): a client with an IAP bridge subscribes through the store,
 * everything else goes through the web checkout.
 *
 * Store purchases never grant entitlement client-side: after any purchase or
 * restore, hand the result to the server (`POST /billing/iap/validate`) and
 * re-derive entitlement from `GET /subscription` (#97). The `jws` field
 * exists so the server can verify independently.
 *
 * All timestamps are epoch milliseconds.
 */

export interface IapSupportStatus {
	supported: boolean;
	platform: 'ios' | 'android' | 'unsupported';
	reason?: string;
}

export type IapProductKind =
	| 'subscription'
	| 'consumable'
	| 'nonConsumable'
	| 'nonRenewingSubscription';

/**
 * The store environment a transaction was made in. Server-side validation
 * must never grant production entitlement from a `sandbox`/`xcode` purchase;
 * `unknown` (iOS 15) means the server derives it from the JWS instead.
 */
export type IapStoreEnvironment = 'production' | 'sandbox' | 'xcode' | 'unknown';

export interface IapIntroOffer {
	id?: string;
	paymentMode: 'freeTrial' | 'payAsYouGo' | 'payUpFront';
	displayPrice: string;
	price: number;
	/** ISO 8601 duration of one offer period, e.g. `P1W`. */
	period: string;
	periodCount: number;
}

export interface IapSubscriptionInfo {
	groupId: string;
	/** ISO 8601 duration of one renewal period, e.g. `P1M`. */
	period: string;
	introOffer?: IapIntroOffer;
	/**
	 * Whether this store account may still redeem `introOffer`. Gate any
	 * "free trial" copy on this — Apple enforces one intro offer per Apple
	 * ID and silently won't honor a second.
	 */
	introEligible: boolean;
}

export interface IapProduct {
	id: string;
	kind: IapProductKind;
	title: string;
	description: string;
	/** Locale-formatted price for display, e.g. `$9.99`. */
	displayPrice: string;
	price: number;
	/** ISO 4217 currency code; empty when the OS can't report it. */
	currency: string;
	subscription?: IapSubscriptionInfo;
}

/**
 * A verified store transaction. Client fields are for UI only — entitlement
 * always comes from the server after it validates `jws` / reconciles with
 * RevenueCat.
 */
export interface IapPurchase {
	productId: string;
	transactionId: string;
	originalTransactionId: string;
	purchasedAt: number;
	expiresAt?: number;
	revokedAt?: number;
	state: 'purchased' | 'revoked';
	willAutoRenew?: boolean;
	/** The UUID the purchase was attributed to (StoreKit appAccountToken). */
	appAccountToken?: string;
	quantity: number;
	ownership: 'purchased' | 'familyShared';
	environment: IapStoreEnvironment;
	/** StoreKit 2 signed transaction (JWS) for server-side validation. */
	jws: string;
	bundleId: string;
}

export interface IapPurchaseResult {
	/**
	 * `purchased` — done, `purchase` is set. `pending` — awaiting external
	 * action (Ask to Buy); the transaction arrives via `onPurchaseUpdated`.
	 * `cancelled` — the user dismissed the payment sheet (not an error).
	 */
	outcome: 'purchased' | 'pending' | 'cancelled';
	purchase?: IapPurchase;
}

export interface IapSubscriptionStatus {
	productId: string;
	/** True while the subscription grants service (subscribed or in grace). */
	active: boolean;
	state?: 'subscribed' | 'expired' | 'inBillingRetry' | 'inGracePeriod' | 'revoked';
	willAutoRenew?: boolean;
	expiresAt?: number;
	environment?: IapStoreEnvironment;
}

export interface IapPurchaseOptions {
	/**
	 * Account attribution forwarded to the store — MUST be a UUID string
	 * (StoreKit rejects anything else), so derive one deterministically from
	 * the Pendi userId rather than passing the record id.
	 */
	appAccountToken?: string;
	quantity?: number;
}

export interface IapBridge {
	/** Whether store purchases work here (false on desktop, iOS < 15, and Android until Play Billing lands). */
	isSupported(): Promise<IapSupportStatus>;
	getProducts(productIds: string[]): Promise<IapProduct[]>;
	/** Run the store payment flow. Resolves for every normal outcome, including cancellation. */
	purchase(productId: string, options?: IapPurchaseOptions): Promise<IapPurchaseResult>;
	/** User-initiated restore (store sync) — wire to an explicit "Restore Purchases" button. */
	restorePurchases(): Promise<IapPurchase[]>;
	/** Current verified entitlements without a store sync — cheap launch-time check. */
	getEntitlements(): Promise<IapPurchase[]>;
	getSubscriptionStatus(productId: string): Promise<IapSubscriptionStatus>;
	/**
	 * Open the store's OWN manage/cancel surface (StoreKit manage sheet →
	 * `itms-apps` subscriptions settings). Under Apple's anti-steering rules
	 * this is the only in-app management affordance for a store sub —
	 * never link out to a web billing portal on iOS.
	 */
	manageSubscriptions(): Promise<void>;
	/** Renewals, Ask to Buy approvals, refunds/revocations. Returns an unlisten fn. */
	onPurchaseUpdated(handler: (purchase: IapPurchase) => void): Promise<() => void>;
}
