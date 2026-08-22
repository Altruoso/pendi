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
 * Store-IAP purchase flow (#100 iOS / #99 Android). An IAP bridge PRESENT means
 * this client subscribes through its store and Dodo checkout is for everyone
 * else (#97). Nothing here grants entitlement: every receipt goes to
 * `POST /billing/iap/validate` and the client re-derives from the refetched
 * `GET /subscription`.
 */

export function isStoreClient(): boolean {
	return !!runtime.iap();
}

// One probe per launch. A rejecting probe caches the same "no store" answer the
// bridge's own failure stub gives, so nothing recoverable is masked.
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
 * 'none' is no IAP bridge at all, so web checkout applies. 'unavailable' IS a
 * store client — external checkout stays forbidden — whose store cannot sell
 * here, and nothing about that is transient, so surfaces offer no retry. Only
 * under 'ready' is a failed offer load worth retrying.
 */
export type StoreAvailability = 'ready' | 'unavailable' | 'none';

export async function storeAvailability(): Promise<StoreAvailability> {
	const iap = runtime.iap();
	if (!iap) return 'none';
	const s = await probeSupport(iap);
	return s.supported && s.platform !== 'unsupported' ? 'ready' : 'unavailable';
}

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
 * Thrown BEFORE any payment sheet opens, when a DIFFERENT billing method still
 * owns the subscription: two must never bill at once. `manageOn` says where that
 * method lives, so the surface can offer the one compliant manage affordance
 * (manage-routing.ts).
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
	/** Whether THIS store account may still redeem the intro offer (one per Apple
	 *  ID / Google account, store-enforced) — gates any "free trial" copy. */
	introEligible: boolean;
}

/**
 * The store's own view of our subscription product. Null when this client has no
 * store path or no product id is configured for its platform — and a caller may
 * fall back to Dodo checkout ONLY when `isStoreClient()` is also false; a store
 * client with a missing offer shows a retry.
 */
export async function loadStoreOffer(config: PublicBillingConfig): Promise<StoreOffer | null> {
	const iap = runtime.iap();
	if (!iap) return null;
	const support = await iap.isSupported();
	if (!support.supported || support.platform === 'unsupported') return null;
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
 * `outcome` is the STORE's verdict; `entitled` is the SERVER's, read fresh after
 * the receipt synced, so a surface may only celebrate when the server agrees.
 */
export interface StorePurchaseOutcome {
	outcome: 'purchased' | 'pending' | 'cancelled' | 'already-subscribed';
	entitled: boolean;
	/** False on a 'purchased' means the receipt is buffered and retried, so it is
	 *  never lost and never toasted as a bare error: the user HAS paid. */
	synced: boolean;
	/** The server rejected the receipt as belonging to ANOTHER Pendi account
	 *  (409 IAP_ACCOUNT_MISMATCH) — surface guidance, never a success toast. */
	conflict?: 'account-mismatch';
}

export function isIapAccountMismatch(e: unknown): boolean {
	return e instanceof PendiApiError && e.status === 409 && e.code === 'IAP_ACCOUNT_MISMATCH';
}

function scheduleFlushRetries(): void {
	for (const delayMs of [5_000, 30_000]) {
		setTimeout(() => void flushStorePurchases(), delayMs);
	}
}

/**
 * 'cancelled' is a normal outcome rather than an error, and 'pending' is Ask to
 * Buy, whose transaction lands later through the purchase-updated listener.
 *
 * Single-biller exclusivity runs FIRST, on freshly-hydrated state: while ANY paid
 * method still owns the subscription — even one granting no access right now — no
 * second method may charge.
 */
export async function purchaseFromStore(offer: StoreOffer): Promise<StorePurchaseOutcome> {
	const iap = runtime.iap();
	if (!iap) throw new Error('Store purchases are not available here.');
	await subscription.hydrate();
	// Fail CLOSED: `hydrate()` swallows fetch errors, so the guard below would pass
	// with zero server knowledge and open a sheet over a live sub the server cannot
	// refuse post-charge. A free hosted user always has a DTO and local mode's
	// `current` is LOCAL_ENTITLED, so null uniquely means "couldn't verify".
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
				// Delivered and definitively rejected — no retry changes it, and the
				// purchase stays attributed to its buyer; it just isn't THIS account's.
				return {
					outcome: 'purchased',
					entitled: subscription.aiEntitled,
					synced: true,
					conflict: 'account-mismatch'
				};
			}
			// Charged, with the receipt stranded: buffer and retry in the background,
			// never a bare post-charge error.
			bufferPurchase(result.purchase, offer.platform);
			scheduleFlushRetries();
			return { outcome: 'purchased', entitled: subscription.aiEntitled, synced: false };
		}
	}
	return { outcome: result.outcome, entitled: subscription.aiEntitled, synced: false };
}

/** `found` separates "the store had a purchase we submitted" from "this store
 *  account owns nothing", so a receipt that submitted but has not granted yet is
 *  never mislabelled. */
export interface StoreRestoreResult {
	entitled: boolean;
	found: boolean;
}

/** The button the stores require. With nothing to restore it still reconciles, so
 *  an RC-known sub reattaches. */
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
		// Reconcile anyway, so an RC-known sub whose webhook already landed reattaches
		// to this account.
		await api.validateIap(platform);
		await subscription.hydrate();
	}
	return { entitled: subscription.aiEntitled, found: active != null };
}

let purchaseSyncRegistered = false;

// Receipts that couldn't reach the server yet — one that arrived while nobody was
// signed in, or a sync that failed transiently. Keyed by transactionId so a
// redelivered event overwrites rather than duplicates.
const pendingPurchases = new Map<string, { purchase: IapPurchase; platform: 'ios' | 'android' }>();

function bufferPurchase(purchase: IapPurchase, platform: 'ios' | 'android'): void {
	pendingPurchases.set(purchase.transactionId, { purchase, platform });
}

/**
 * Called on logout and account deletion, so a receipt buffered under user A can
 * never flush under user B after an account switch on one device: the server's
 * token guard is null-pass for tokenless receipts (Play purchase tokens, store-app
 * redemptions), so an A-receipt validated under B would TRANSFER A's paid sub to
 * B through RevenueCat. A's owner loses nothing — webhooks, Restore Purchases and
 * the next launch's heal all reconverge it.
 */
export function resetStorePurchases(): void {
	pendingPurchases.clear();
}

/**
 * Renewals, Ask to Buy approvals, store-app offer redemptions and revocations all
 * arrive here, each revalidated exactly like a foreground purchase. No-op without
 * a bridge, so shells can call it blindly, and registering before the session
 * restores is safe: pre-login events buffer, and {@link flushStorePurchases}
 * delivers them once a user is in.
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
				// No hosted entitlement to update YET, so hold the receipt: auth flushes
				// it right after the next login hydrates the subscription.
				if (!auth.isLoggedIn) {
					bufferPurchase(purchase, platform);
					return;
				}
				void syncPurchase(purchase, platform).catch((e) => {
					// Except a 409 mismatch, which the server decides deterministically and
					// which would therefore retry the same rejection forever.
					if (!isIapAccountMismatch(e)) bufferPurchase(purchase, platform);
				});
			});
		})
		.catch(() => {
			purchaseSyncRegistered = false; // bridge probe failed — allow a retry
		});
}

/**
 * Called after a login or session restore completes its `subscription.hydrate()`,
 * through a dynamic import, because auth ⇄ store-purchase would otherwise be a
 * module cycle. Only the FRESHEST receipt is validated — they all describe the
 * same subscription, and RevenueCat pulls the full history server-side.
 */
export async function flushStorePurchases(): Promise<void> {
	if (!auth.isLoggedIn) return;
	if (pendingPurchases.size) {
		let drained = [...pendingPurchases.values()];
		pendingPurchases.clear();
		// Mirror of the server's verifyIapAccountToken: drop a receipt whose
		// appAccountToken names a DIFFERENT user than the session flushing it. It
		// covers Android, which the server cannot — an opaque Play purchase token
		// carries no extractable id, but the plugin surfaces the buyer's
		// obfuscatedAccountId here.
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
					// Definitive: this one will 409 identically forever, so drop IT and keep
					// the rest — otherwise a legitimate receipt starves behind it.
					for (const d of drained) {
						if (d.purchase !== freshest) bufferPurchase(d.purchase, d.platform);
					}
				} else {
					for (const d of drained) bufferPurchase(d.purchase, d.platform);
				}
			}
		}
	}
	await healLostPurchases();
}

/** Mirrors {@link iapAccountToken} but never falls back to a random UUID, since
 *  a comparison key must be deterministic. */
async function sessionIapToken(): Promise<string | null> {
	const userId = auth.user?.id;
	if (!userId) return null;
	try {
		return await uuidV5(userId, PENDI_IAP_NAMESPACE);
	} catch {
		// No WebCrypto: skip the client-side filter rather than dropping receipts on
		// a guess.
		return null;
	}
}

// Flagged BEFORE any awaiting, so overlapping flushes (login plus the retry
// timers) can't run the heal twice.
let healAttempted = false;

/**
 * Heal a LOST store purchase — a charge whose validate call never landed (app
 * killed mid-sync, network drop after the sheet, missed webhook). Xcode/StoreKit
 * -config transactions are skipped, since the server rejects that env in prod
 * anyway, and an account-mismatch rejection stops the heal for good.
 */
async function healLostPurchases(): Promise<void> {
	if (healAttempted) return;
	healAttempted = true;
	const iap = runtime.iap();
	if (!iap) return;
	if ((await storeAvailability()) !== 'ready') return;
	if (subscription.aiEntitled) return;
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

// StoreKit only accepts a UUID, so this is derived DETERMINISTICALLY from the
// Pendi userId — UUIDv5 under the SHARED `@pendi/types` namespace, byte-identical
// to what the server derives when it checks a receipt against the signed-in
// account. It correlates a bare store transaction back to an account even before
// RC's app_user_id mapping exists.

async function iapAccountToken(): Promise<string | undefined> {
	const userId = auth.user?.id;
	if (!userId) return undefined;
	try {
		return await uuidV5(userId, PENDI_IAP_NAMESPACE);
	} catch {
		// No WebCrypto (ancient webview): a random UUID still satisfies StoreKit,
		// and attribution then rests on app_user_id alone, which is the primary path.
		return typeof crypto !== 'undefined' && 'randomUUID' in crypto
			? crypto.randomUUID()
			: undefined;
	}
}
