import {
	PENDI_IAP_NAMESPACE,
	uuidV5,
	type ManagementPlatform,
	type PublicBillingConfig
} from '@pendi/types';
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
	// Keyed by the client's own platform — no store-brand branch.
	const productId = config.storeProductIds?.[support.platform];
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
	// Fail CLOSED when the fresh read never succeeded: hydrate() swallows fetch
	// errors, so on a FIRST failed fetch `current` stays null and the guard below
	// would pass with zero server knowledge — opening a payment sheet over an
	// existing live sub the server can't refuse post-charge. A genuinely free
	// hosted user always has a DTO (the server returns a free view) and local
	// mode's `current` is the non-null LOCAL_ENTITLED, so null here uniquely
	// means "couldn't verify" — a retryable error, never a sheet.
	if (auth.isLoggedIn && !subscription.current) {
		throw new Error("Couldn't verify your subscription just now – please try again.");
	}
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

/** Outcome of a "Restore Purchases" tap. `found` distinguishes "the store had a
 *  purchase we submitted" from "this store account owns nothing" — so a receipt
 *  that submitted but hasn't granted yet (transient server/RC issue) is never
 *  mislabelled "nothing to restore". */
export interface StoreRestoreResult {
	entitled: boolean;
	found: boolean;
}

/**
 * User-initiated "Restore Purchases" (store account sync — the mandatory
 * button). Validates the freshest restored receipt server-side and refreshes;
 * with nothing to restore it still reconciles, so an RC-known sub reattaches.
 * Returns whether the user ended up entitled AND whether the store actually had
 * a purchase to submit (so the caller can tell "not entitled yet" from "nothing
 * here").
 */
export async function restoreFromStore(platform?: 'ios' | 'android'): Promise<StoreRestoreResult> {
	const iap = runtime.iap();
	if (!iap) return { entitled: false, found: false };
	if (!platform) {
		const support = await iap.isSupported();
		if (!support.supported || support.platform === 'unsupported')
			return { entitled: false, found: false };
		platform = support.platform;
	}
	const purchases = await iap.restorePurchases();
	const active = pickFreshest(purchases);
	if (active) {
		await syncPurchase(active, platform);
	} else {
		// Nothing owned on this store account — reconcile once anyway so an
		// RC-known sub (its webhook already landed) reattaches to this account.
		await api.validateIap(platform);
		await subscription.hydrate();
	}
	return { entitled: subscription.aiEntitled, found: active != null };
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
 * Drop every buffered receipt. Called on logout/account deletion so a receipt
 * buffered under user A can never flush under user B's session after an
 * account switch on the same device — the server's token guard is null-pass
 * for tokenless receipts (Play purchase tokens, store-app offer redemptions),
 * so an A-receipt validated under B would TRANSFER A's paid sub to B via
 * RevenueCat. Pending retry timers become harmless no-ops once the buffer is
 * empty. The rightful owner loses nothing: RC webhooks, Restore Purchases,
 * and the next launch's heal all reconverge the sub on their own account.
 */
export function resetStorePurchases(): void {
	pendingPurchases.clear();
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
				void syncPurchase(purchase, platform).catch((e) => {
					// Transient server/network failure: keep the receipt so a later
					// flush retries it — and RC's own webhook (or the next launch's
					// reconcile) converges the record regardless. Never crash the
					// app over a background transaction. The 409 account mismatch is
					// DEFINITIVE (the server compares tokens deterministically), so
					// re-buffering it would just retry the same rejection forever.
					if (!isIapAccountMismatch(e)) bufferPurchase(purchase, platform);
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
		let drained = [...pendingPurchases.values()];
		pendingPurchases.clear();
		// Client-side mirror of the server's verifyIapAccountToken: drop any
		// receipt whose appAccountToken names a DIFFERENT user than the session
		// flushing it (a shared-device receipt buffered while signed out). Unlike
		// the server — which can't extract a token from an opaque Play purchase
		// token — this works on Android too, because the plugin surfaces the
		// buyer's obfuscatedAccountId as appAccountToken on the buffered purchase.
		const sessionToken = await sessionIapToken();
		if (sessionToken) {
			drained = drained.filter(
				(d) =>
					!d.purchase.appAccountToken ||
					d.purchase.appAccountToken.toLowerCase() === sessionToken.toLowerCase()
			);
		}
		const freshest = pickFreshest(drained.map((d) => d.purchase));
		if (freshest) {
			const platform =
				drained.find((d) => d.purchase === freshest)?.platform ?? drained[0].platform;
			try {
				await syncPurchase(freshest, platform);
			} catch (e) {
				if (isIapAccountMismatch(e)) {
					// Definitive 409: this receipt belongs to another Pendi account and
					// will 409 identically forever — drop IT for good, keep the rest so
					// the next flush tries the next-freshest instead of starving a
					// legitimate receipt behind the poisoned one. The rightful owner
					// keeps the sub via RC attribution / webhooks / their own restore.
					for (const d of drained) {
						if (d.purchase !== freshest) bufferPurchase(d.purchase, d.platform);
					}
				} else {
					// Server/network blip: put everything back for the next flush.
					for (const d of drained) bufferPurchase(d.purchase, d.platform);
				}
			}
		}
	}
	await healLostPurchases();
}

/** The signed-in session's deterministic store-attribution token (UUIDv5 of
 *  the userId), or null when unavailable — mirrors iapAccountToken() but never
 *  falls back to a random UUID (a comparison key must be deterministic). */
async function sessionIapToken(): Promise<string | null> {
	const userId = auth.user?.id;
	if (!userId) return null;
	try {
		return await uuidV5(userId, PENDI_IAP_NAMESPACE);
	} catch {
		// No WebCrypto: can't derive the comparison key — skip the client-side
		// filter rather than dropping receipts on a guess.
		return null;
	}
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
	// Server already knows a store sub — keyed off the platform axis (any store
	// backend), never the RC brand.
	if (subscription.manageOn === 'ios' || subscription.manageOn === 'android') return;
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
// userId — UUIDv5 under the SHARED `@pendi/types` namespace, byte-identical to
// what the server derives when it verifies a submitted receipt against the
// signed-in account (the 409 IAP_ACCOUNT_MISMATCH check). The same user always
// attributes to the same token, letting the server correlate a bare store
// transaction back to the account even before RC's app_user_id mapping exists.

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
