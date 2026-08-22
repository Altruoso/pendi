/**
 * Native in-app-purchase bridge, declared here so app-core stays web-safe. Its
 * PRESENCE is the "store IAP available" signal (#97); web/desktop leave it
 * undefined and go through the web checkout.
 *
 * Store purchases never grant entitlement client-side: hand every purchase or
 * restore to `POST /billing/iap/validate` and re-derive from `GET /subscription`.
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

/** Server-side validation must never grant production entitlement from a
 *  `sandbox`/`xcode` purchase. `unknown` (iOS 15) means derive it from the JWS. */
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
	/** Gate any "free trial" copy on this: Apple enforces one intro offer per Apple
	 *  ID and silently won't honor a second. */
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

/** A verified store transaction. Client fields are for UI only — entitlement
 *  always comes from the server, after it validates `jws`. */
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
	/** `purchased` sets `purchase`; `pending` (Ask to Buy) delivers it later through
	 *  `onPurchaseUpdated`; `cancelled` is a dismissed sheet, not an error. */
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
	/** MUST be a UUID string — StoreKit rejects anything else — so derive one
	 *  deterministically from the Pendi userId rather than passing the record id. */
	appAccountToken?: string;
	quantity?: number;
}

export interface IapBridge {
	/** False on desktop, on iOS < 15, and on Android until Play Billing lands. */
	isSupported(): Promise<IapSupportStatus>;
	getProducts(productIds: string[]): Promise<IapProduct[]>;
	/** Run the store payment flow. Resolves for every normal outcome, including cancellation. */
	purchase(productId: string, options?: IapPurchaseOptions): Promise<IapPurchaseResult>;
	/** User-initiated restore (store sync) — wire to an explicit "Restore Purchases" button. */
	restorePurchases(): Promise<IapPurchase[]>;
	/** Current verified entitlements without a store sync — cheap launch-time check. */
	getEntitlements(): Promise<IapPurchase[]>;
	getSubscriptionStatus(productId: string): Promise<IapSubscriptionStatus>;
	/** Under Apple's anti-steering rules this is the only in-app management
	 *  affordance for a store sub — never link out to a web billing portal on iOS. */
	manageSubscriptions(): Promise<void>;
	/** Renewals, Ask to Buy approvals, refunds/revocations. Returns an unlisten fn. */
	onPurchaseUpdated(handler: (purchase: IapPurchase) => void): Promise<() => void>;
}
