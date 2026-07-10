import type { ManagementPlatform, PublicBillingConfig } from '@pendi/types';
import { PendiApiError } from '@pendi/client';
import type { IapBridge, IapProduct, IapPurchase, IapSupportStatus } from './iap-bridge.js';
import { api } from './api.js';
import { auth } from './auth.svelte.js';
import { runtime } from './runtime.js';
import { subscription } from './subscription.svelte.js';

/**
 * Store-IAP purchase flow (#100 iOS / #99 Android) — the client half of the
 * capability rule from #97: an IAP bridge PRESENT means this client subscribes
 * through its store; Dodo checkout is for everyone else. Platform-neutral by
 * construction: everything store-specific lives behind the IapBridge, so the
 * Android bridge drops into these exact paths.
 *
 * Nothing here grants entitlement. Every purchase/restore hands its receipt
 * (StoreKit 2 JWS / Play purchase token) to `POST /billing/iap/validate`, the
 * server registers it with RevenueCat and reconciles, and the client re-derives
 * from the refetched `GET /subscription` — the #97 single-writer model.
 */

/** True when this client subscribes through a store (mobile IAP bridge wired). */
export function isStoreClient(): boolean {
	return !!runtime.iap();
}

// One support probe per launch. The native bridge already probes at init and
// degrades to a deterministic `{supported:false}` stub on failure, so a cached
// result can't mask a store that would have come back — a rejecting probe here
// is the same "no store" answer, kept stable so every surface agrees.
let supportProbe: Promise<IapSupportStatus> | null = null;

function probeSupport(iap: IapBridge): Promise<IapSupportStatus> {
	if (!supportProbe) {
		supportProbe = iap.isSupported().catch(
			(): IapSupportStatus => ({
				supported: false,
				platform: 'unsupported',
				reason: 'support probe failed'
			})
		);
	}
	return supportProbe;
}

/**
 * The three honest store states a purchase surface renders from:
 *  - 'none'        — no IAP bridge at all (web/desktop) → web checkout applies.
 *  - 'unavailable' — this IS a store client (bridge present, so external
 *                    checkout stays forbidden) but the store can't sell here —
 *                    e.g. Android before Play Billing ships. Surfaces say
 *                    "subscriptions aren't available in this version yet",
 *                    never a retry (nothing transient about it).
 *  - 'ready'       — the store works; a failed offer load is transient and MAY
 *                    show a retry.
 */
export type StoreAvailability = 'ready' | 'unavailable' | 'none';

/** Resolve (and cache for the launch) whether this client's store can sell. */
export async function storeAvailability(): Promise<StoreAvailability> {
	const iap = runtime.iap();
	if (!iap) return 'none';
	const s = await probeSupport(iap);
	return s.supported && s.platform !== 'unsupported' ? 'ready' : 'unavailable';
}

/** The store platform THIS device buys through (same cached probe), or
 *  undefined when there is no working store here. */
export async function storeDevicePlatform(): Promise<'ios' | 'android' | undefined> {
	const iap = runtime.iap();
	if (!iap) return undefined;
	const s = await probeSupport(iap);
	return s.supported && s.platform !== 'unsupported' ? s.platform : undefined;
}

/** Open THIS store's own manage/cancel surface (StoreKit sheet / Play app) —
 *  the sole in-app management affordance allowed for a store sub. */
export async function manageStoreSubscriptions(): Promise<void> {
	await runtime.iap()?.manageSubscriptions();
}

/**
 * Thrown by {@link purchaseFromStore} BEFORE any payment sheet opens when a
 * DIFFERENT billing method still owns the subscription (single-biller
 * exclusivity — two methods must never bill at once, so the old one has to
 * fully end first). `manageOn` says where that method lives, so the surface
 * renders the one compliant manage affordance (see manage-routing.ts).
 */
export class StorePurchaseBlockedError extends Error {
	readonly manageOn: ManagementPlatform;
	constructor(manageOn: ManagementPlatform) {
		super('Another billing method already covers this subscription.');
		this.name = 'StorePurchaseBlockedError';
		this.manageOn = manageOn;
	}
}

export interface StoreOffer {
	platform: 'ios' | 'android';
	product: IapProduct;
	/** Whether THIS store account may still redeem the intro offer — gates any
	 *  "free trial" copy (one per Apple ID / Google account, store-enforced). */
	introEligible: boolean;
}

/**
 * Resolve the store's own view of our subscription product: real localized
 * price, intro offer, eligibility. Null when this client has no store path
 * (no bridge / unsupported) or no product id is configured for the platform —
 * callers fall back to the web (Dodo) checkout ONLY when `isStoreClient()` is
 * also false; a store client with a missing offer shows a retry, never Dodo.
 */
export async function loadStoreOffer(config: PublicBillingConfig): Promise<StoreOffer | null> {
	const iap = runtime.iap();
	if (!iap) return null;
	const support = await iap.isSupported();
	if (!support.supported || support.platform === 'unsupported') return null;
	const productId =
		support.platform === 'ios' ? config.appstoreProductId : config.playstoreProductId;
	if (!productId) return null;
	const [product] = await iap.getProducts([productId]);
	if (!product) return null;
	return {
		platform: support.platform,
		product,
		introEligible: product.subscription?.introEligible ?? false
	};
}

/**
 * The honest result of a store purchase flow. `outcome` is the STORE's verdict;
 * `entitled` is the SERVER's (read fresh after the receipt synced) — a surface
 * must only celebrate when the server agrees, otherwise say "payment received,
 * finishing setup". `synced: false` on a completed purchase means the receipt
 * couldn't reach the server yet: it is buffered and retried automatically
 * (5s/30s, plus every later flush), so the purchase is never lost — and never
 * toasted as a bare error (the user HAS paid).
 */
export interface StorePurchaseOutcome {
	outcome: 'purchased' | 'pending' | 'cancelled' | 'already-subscribed';
	/** Fresh server entitlement after the sync (false while it hasn't landed). */
	entitled: boolean;
	/** Whether the receipt reached the server (meaningful for 'purchased' only). */
	synced: boolean;
	/** The server rejected the receipt as belonging to ANOTHER Pendi account
	 *  (409 IAP_ACCOUNT_MISMATCH) — surface guidance, never a success toast. */
	conflict?: 'account-mismatch';
}

/** Whether an error is the server's 409 "this receipt is linked to a different
 *  Pendi account" rejection (shared by the purchase and restore paths). */
export function isIapAccountMismatch(e: unknown): boolean {
	return e instanceof PendiApiError && e.status === 409 && e.code === 'IAP_ACCOUNT_MISMATCH';
}

/** Post-charge sync failed: retry the buffered flush shortly (5s), then once
 *  more (30s). The receipt stays buffered, so any later flush (login, launch
 *  heal) also picks it up — a charged user is never stranded. */
function scheduleFlushRetries(): void {
	for (const delayMs of [5_000, 30_000]) {
		setTimeout(() => void flushStorePurchases(), delayMs);
	}
}

/**
 * Run the store payment sheet for the offer and, on success, validate the
 * receipt server-side + refresh the subscription store. Returns the honest
 * {@link StorePurchaseOutcome} so the caller drives its own copy ('cancelled'
 * is a normal outcome, not an error; 'pending' is Ask to Buy — the transaction
 * lands later through the purchase-updated listener).
 *
 * Single-biller exclusivity runs FIRST, on freshly-hydrated state (never the
 * last render's view): while ANY paid method still owns the subscription —
 * even one granting no access right now — no second method may charge.
 * The same store routes to its own manage sheet ('already-subscribed'); any
 * OTHER method throws {@link StorePurchaseBlockedError} before a sheet opens.
 */
export async function purchaseFromStore(offer: StoreOffer): Promise<StorePurchaseOutcome> {
	const iap = runtime.iap();
	if (!iap) throw new Error('Store purchases are not available here.');
	await subscription.hydrate();
	if (subscription.hasActivePaidSource) {
		if (subscription.manageOn === offer.platform) {
			return { outcome: 'already-subscribed', entitled: subscription.aiEntitled, synced: false };
		}
		throw new StorePurchaseBlockedError(subscription.manageOn);
	}
	const result = await iap.purchase(offer.product.id, {
		appAccountToken: await iapAccountToken()
	});
	if (result.outcome === 'purchased' && result.purchase) {
		try {
			await syncPurchase(result.purchase, offer.platform);
			return { outcome: 'purchased', entitled: subscription.aiEntitled, synced: true };
		} catch (e) {
			if (isIapAccountMismatch(e)) {
				// Delivered and definitively rejected — no retry will change it; the
				// purchase stays attributed to its buyer (money-fairness), it just
				// isn't THIS account's.
				return {
					outcome: 'purchased',
					entitled: subscription.aiEntitled,
					synced: true,
					conflict: 'account-mismatch'
				};
			}
			// The user HAS been charged and the receipt couldn't reach the server:
			// buffer + retry in the background — never a bare post-charge error.
			bufferPurchase(result.purchase, offer.platform);
			scheduleFlushRetries();
			return { outcome: 'purchased', entitled: subscription.aiEntitled, synced: false };
		}
	}
	return { outcome: result.outcome, entitled: subscription.aiEntitled, synced: false };
}

/**
 * User-initiated "Restore Purchases" (store account sync — the mandatory
 * button). Validates the freshest restored receipt server-side and refreshes;
 * with nothing to restore it still reconciles, so an RC-known sub reattaches.
 * Returns whether the user ended up entitled.
 */
export async function restoreFromStore(platform?: 'ios' | 'android'): Promise<boolean> {
	const iap = runtime.iap();
	if (!iap) return false;
	if (!platform) {
		const support = await iap.isSupported();
		if (!support.supported || support.platform === 'unsupported') return false;
		platform = support.platform;
	}
	const purchases = await iap.restorePurchases();
	const active = pickFreshest(purchases);
	if (active) {
		await syncPurchase(active, platform);
	} else {
		await api.validateIap(platform);
		await subscription.hydrate();
	}
	return subscription.aiEntitled;
}

let purchaseSyncRegistered = false;

// Receipts that couldn't reach the server yet — arrived while nobody was
// signed in (a launch-time renewal or Ask to Buy approval landing on the
// welcome screen), or whose sync failed transiently. Keyed by transactionId so
// a redelivered event overwrites, never duplicates. Drained by
// {@link flushStorePurchases} after the next login's entitlement hydrate.
const pendingPurchases = new Map<string, { purchase: IapPurchase; platform: 'ios' | 'android' }>();

function bufferPurchase(purchase: IapPurchase, platform: 'ios' | 'android'): void {
	pendingPurchases.set(purchase.transactionId, { purchase, platform });
}

/**
 * Register the app-lifetime purchase-updated listener ONCE (call from the
 * shell after the runtime is wired). Renewals, Ask to Buy approvals, offer-code
 * redemptions made in the store app, and refunds/revocations all arrive here —
 * each gets its receipt revalidated server-side, exactly like a foreground
 * purchase. No-op without a bridge (web/desktop) so shells can call it blindly.
 *
 * Registering before the session restores is safe BY DESIGN: pre-login events
 * buffer and {@link flushStorePurchases} delivers them once a user is in.
 */
export function initStorePurchaseSync(): void {
	const iap = runtime.iap();
	if (!iap || purchaseSyncRegistered) return;
	purchaseSyncRegistered = true;
	void probeSupport(iap)
		.then((support) => {
			if (!support.supported || support.platform === 'unsupported') return;
			const platform = support.platform as 'ios' | 'android';
			return iap.onPurchaseUpdated((purchase) => {
				// Signed-out / local profiles have no hosted entitlement to update
				// YET — hold the receipt; auth flushes it right after the next
				// login hydrates the subscription, so it is never dropped.
				if (!auth.isLoggedIn) {
					bufferPurchase(purchase, platform);
					return;
				}
				void syncPurchase(purchase, platform).catch(() => {
					// Transient server/network failure: keep the receipt so a later
					// flush retries it — and RC's own webhook (or the next launch's
					// reconcile) converges the record regardless. Never crash the
					// app over a background transaction.
					bufferPurchase(purchase, platform);
				});
			});
		})
		.catch(() => {
			purchaseSyncRegistered = false; // bridge probe failed — allow a retry
		});
}

/**
 * Deliver any buffered store receipts to the server, then run the
 * once-per-launch lost-purchase heal. Called after a login / session restore
 * completes its `subscription.hydrate()` (auth wires this via dynamic import —
 * auth ⇄ store-purchase would otherwise be a module cycle). Drains the buffer
 * and validates the FRESHEST receipt (they all describe the same subscription;
 * RevenueCat pulls the full history from the store server-side), re-buffering
 * everything on failure so a later flush retries. Safe to call any time:
 * no-ops signed out, empty, or without a bridge.
 */
export async function flushStorePurchases(): Promise<void> {
	if (!auth.isLoggedIn) return;
	if (pendingPurchases.size) {
		const drained = [...pendingPurchases.values()];
		pendingPurchases.clear();
		const freshest = pickFreshest(drained.map((d) => d.purchase));
		if (freshest) {
			const platform =
				drained.find((d) => d.purchase === freshest)?.platform ?? drained[0].platform;
			try {
				await syncPurchase(freshest, platform);
			} catch {
				// Server/network blip: put everything back for the next flush.
				for (const d of drained) bufferPurchase(d.purchase, d.platform);
			}
		}
	}
	await healLostPurchases();
}

// The heal runs at most once per app launch — flagged BEFORE any awaiting so
// overlapping flushes (login + retry timers) can't run it twice.
let healAttempted = false;

/**
 * Heal a LOST store purchase: a charge whose validate call never landed (app
 * killed mid-sync, network drop after the sheet, missed webhook). After the
 * first authenticated hydrate, if this is a WORKING store client and the
 * server still shows neither entitlement nor a store source, read the store's
 * own current entitlements and hand the freshest to the server — retrying on
 * a 2s/8s backoff for a flaky first launch. Xcode/StoreKit-config
 * transactions are skipped (the server rejects that env in prod anyway);
 * an account-mismatch rejection stops the heal for good (it is definitive).
 */
async function healLostPurchases(): Promise<void> {
	if (healAttempted) return;
	healAttempted = true;
	const iap = runtime.iap();
	if (!iap) return;
	if ((await storeAvailability()) !== 'ready') return;
	if (subscription.aiEntitled) return;
	if (subscription.current?.source === 'rc') return; // server already knows the store sub
	const platform = await storeDevicePlatform();
	if (!platform) return;
	const purchases = await iap.getEntitlements().catch(() => [] as IapPurchase[]);
	const fresh = pickFreshest(purchases.filter((p) => p.environment !== 'xcode'));
	if (!fresh) return;
	const delays = [2_000, 8_000];
	for (let attempt = 0; ; attempt++) {
		try {
			await syncPurchase(fresh, platform);
			return;
		} catch (e) {
			if (isIapAccountMismatch(e)) return;
			const delay = delays[attempt];
			if (delay == null) return; // out of retries — the next launch tries again
			await new Promise((resolve) => setTimeout(resolve, delay));
		}
	}
}

/** Hand one verified store transaction to the server, then refresh. */
async function syncPurchase(purchase: IapPurchase, platform: 'ios' | 'android'): Promise<void> {
	await api.validateIap(platform, {
		fetchToken: purchase.jws,
		productId: purchase.productId
	});
	await subscription.hydrate();
}

/** The transaction most likely to represent the live sub: latest expiry wins. */
function pickFreshest(purchases: IapPurchase[]): IapPurchase | undefined {
	return purchases
		.filter((p) => p.state === 'purchased' && !!p.jws)
		.sort((a, b) => (b.expiresAt ?? b.purchasedAt) - (a.expiresAt ?? a.purchasedAt))[0];
}

// ── appAccountToken (StoreKit) / obfuscated account id (Play) ─────────────────
// StoreKit only accepts a UUID, so derive one DETERMINISTICALLY from the Pendi
// userId (UUIDv5) — the same user always attributes to the same token, letting
// the server correlate a bare store transaction back to the account even before
// RC's app_user_id mapping exists.

const PENDI_IAP_NAMESPACE = '9f2c1af4-52fd-4f6b-9a83-6c5c5d9f6c21';

async function iapAccountToken(): Promise<string | undefined> {
	const userId = auth.user?.id;
	if (!userId) return undefined;
	try {
		return await uuidV5(userId, PENDI_IAP_NAMESPACE);
	} catch {
		// No WebCrypto (ancient webview): a random UUID still satisfies StoreKit;
		// attribution then rests on app_user_id alone, which is the primary path.
		return typeof crypto !== 'undefined' && 'randomUUID' in crypto
			? crypto.randomUUID()
			: undefined;
	}
}

/** RFC 4122 v5 (SHA-1, name-based) UUID. */
async function uuidV5(name: string, namespace: string): Promise<string> {
	const ns = namespace.replace(/-/g, '');
	const nsBytes = new Uint8Array(16);
	for (let i = 0; i < 16; i++) nsBytes[i] = parseInt(ns.slice(i * 2, i * 2 + 2), 16);
	const nameBytes = new TextEncoder().encode(name);
	const data = new Uint8Array(nsBytes.length + nameBytes.length);
	data.set(nsBytes);
	data.set(nameBytes, nsBytes.length);
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', data));
	const b = hash.slice(0, 16);
	b[6] = (b[6] & 0x0f) | 0x50; // version 5
	b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
	const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
