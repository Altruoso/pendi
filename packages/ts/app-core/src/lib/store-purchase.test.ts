import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PENDI_IAP_NAMESPACE, uuidV5 } from '@pendi/types';
import type { IapPurchase } from './iap-bridge.js';

// Unit tests for the purchase-flow hardening (billing review findings): the
// logout buffer reset, the cross-account flush guard, the definitive-409
// handling, and the fail-closed exclusivity check. The singleton modules
// (auth / subscription / api / runtime) are mocked so the pure buffer/flush
// logic in store-purchase.ts is what's under test; module-level state
// (pendingPurchases, healAttempted, the support probe) is reset per test via
// vi.resetModules() + a fresh dynamic import.

const h = vi.hoisted(() => ({
	auth: { isLoggedIn: false, user: null as { id: string } | null },
	subscription: {
		current: null as unknown,
		aiEntitled: false,
		hasActivePaidSource: false,
		manageOn: 'none',
		trialEligible: true,
		hydrate: vi.fn(async () => {})
	},
	validateIap: vi.fn<(platform?: string, body?: unknown) => Promise<object>>(async () => ({})),
	iap: undefined as Record<string, unknown> | undefined
}));

vi.mock('./auth.svelte.js', () => ({ auth: h.auth }));
vi.mock('./subscription.svelte.js', () => ({ subscription: h.subscription }));
// Delegate at CALL time — tests swap h.validateIap after the module loaded.
vi.mock('./api.js', () => ({
	api: { validateIap: (p: string, b?: unknown) => h.validateIap(p, b) }
}));
vi.mock('./runtime.js', () => ({ runtime: { iap: () => h.iap } }));

type StorePurchaseModule = typeof import('./store-purchase.js');

function purchase(over: Partial<IapPurchase> = {}): IapPurchase {
	return {
		productId: 'app.pendi.ai.monthly',
		transactionId: 'tx-1',
		originalTransactionId: 'otx-1',
		purchasedAt: Date.now(),
		expiresAt: Date.now() + 86_400_000,
		state: 'purchased',
		quantity: 1,
		ownership: 'purchased',
		environment: 'production',
		jws: 'jws-1',
		bundleId: 'app.pendi',
		...over
	} as IapPurchase;
}

/** A minimal working iOS bridge whose purchase-updated listener we capture. */
function makeBridge() {
	let listener: ((p: IapPurchase) => void) | null = null;
	const bridge = {
		isSupported: vi.fn(async () => ({ supported: true, platform: 'ios' as const })),
		getProducts: vi.fn(async () => []),
		purchase: vi.fn(async () => ({ outcome: 'cancelled' as const })),
		restorePurchases: vi.fn(async () => []),
		getEntitlements: vi.fn(async () => [] as IapPurchase[]),
		getSubscriptionStatus: vi.fn(async () => ({ productId: 'p', active: false })),
		manageSubscriptions: vi.fn(async () => {}),
		onPurchaseUpdated: vi.fn((cb: (p: IapPurchase) => void) => {
			listener = cb;
			return () => {};
		})
	};
	return { bridge, fire: (p: IapPurchase) => listener?.(p), hasListener: () => !!listener };
}

async function freshModule(): Promise<StorePurchaseModule> {
	vi.resetModules();
	return import('./store-purchase.js');
}

/** A 409 mismatch built from the FRESH registry's PendiApiError class —
 *  isIapAccountMismatch uses instanceof, and vi.resetModules() re-instances
 *  @pendi/client, so the test file's static import would not match. */
async function mismatch409(): Promise<Error> {
	const { PendiApiError } = await import('@pendi/client');
	return new PendiApiError(409, 'linked to a different account', {
		code: 'IAP_ACCOUNT_MISMATCH'
	});
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	h.auth.isLoggedIn = false;
	h.auth.user = null;
	h.subscription.current = null;
	h.subscription.aiEntitled = false;
	h.subscription.hasActivePaidSource = false;
	h.subscription.manageOn = 'none';
	h.subscription.hydrate = vi.fn(async () => {});
	h.validateIap = vi.fn(async () => ({}));
	h.iap = undefined;
});

describe('resetStorePurchases (logout / account switch)', () => {
	it('clears buffered receipts so a later login cannot flush the previous account’s purchase', async () => {
		const mod = await freshModule();
		const { bridge, fire } = makeBridge();
		h.iap = bridge;
		mod.initStorePurchaseSync();
		await tick(); // listener registration is async (support probe)

		// A renewal lands while nobody is signed in → buffered by design.
		fire(purchase({ transactionId: 'tx-a', jws: 'jws-a' }));

		// User A logs out → the buffer must be dropped with the session.
		mod.resetStorePurchases();

		// User B signs in and the post-login flush runs: nothing may be sent.
		h.auth.isLoggedIn = true;
		h.auth.user = { id: 'user-b' };
		await mod.flushStorePurchases();
		expect(h.validateIap).not.toHaveBeenCalledWith('ios', expect.anything());
	});
});

describe('flushStorePurchases cross-account guard', () => {
	it('drops a buffered receipt whose appAccountToken names ANOTHER user, and syncs the session’s own', async () => {
		const mod = await freshModule();
		const { bridge, fire } = makeBridge();
		h.iap = bridge;
		mod.initStorePurchaseSync();
		await tick();

		const tokenA = await uuidV5('user-a', PENDI_IAP_NAMESPACE);
		const tokenB = await uuidV5('user-b', PENDI_IAP_NAMESPACE);
		// Signed out: both buffer. A's receipt is the FRESHER one — without the
		// guard, freshest-wins would post A's receipt under B's session.
		fire(
			purchase({
				transactionId: 'tx-a',
				jws: 'jws-a',
				appAccountToken: tokenA,
				expiresAt: Date.now() + 30 * 86_400_000
			})
		);
		fire(
			purchase({
				transactionId: 'tx-b',
				jws: 'jws-b',
				appAccountToken: tokenB,
				expiresAt: Date.now() + 86_400_000
			})
		);

		h.auth.isLoggedIn = true;
		h.auth.user = { id: 'user-b' };
		await mod.flushStorePurchases();

		expect(h.validateIap).toHaveBeenCalledTimes(1);
		expect(h.validateIap).toHaveBeenCalledWith('ios', {
			fetchToken: 'jws-b',
			productId: 'app.pendi.ai.monthly'
		});
	});
});

describe('definitive 409 IAP_ACCOUNT_MISMATCH handling', () => {
	it('flush drops the mismatched freshest for good and retries the next-freshest later', async () => {
		const mod = await freshModule();
		const { bridge, fire } = makeBridge();
		h.iap = bridge;
		mod.initStorePurchaseSync();
		await tick();

		// Two TOKENLESS receipts (the server guard can only 409 after the fact);
		// the poisoned one is freshest and 409s deterministically.
		fire(
			purchase({
				transactionId: 'tx-poison',
				jws: 'jws-poison',
				expiresAt: Date.now() + 30 * 86_400_000
			})
		);
		fire(
			purchase({
				transactionId: 'tx-ok',
				jws: 'jws-ok',
				expiresAt: Date.now() + 86_400_000
			})
		);
		const err = await mismatch409();
		h.validateIap = vi.fn(async (_platform?: string, body?: unknown) => {
			if ((body as { fetchToken?: string })?.fetchToken === 'jws-poison') throw err;
			return {};
		});

		h.auth.isLoggedIn = true;
		h.auth.user = { id: 'user-b' };
		await mod.flushStorePurchases();
		// First flush tried the poisoned receipt and dropped it — not re-buffered.
		expect(h.validateIap).toHaveBeenCalledWith('ios', {
			fetchToken: 'jws-poison',
			productId: 'app.pendi.ai.monthly'
		});

		await mod.flushStorePurchases();
		// The legitimate receipt is no longer starved behind the poisoned one.
		expect(h.validateIap).toHaveBeenCalledWith('ios', {
			fetchToken: 'jws-ok',
			productId: 'app.pendi.ai.monthly'
		});
	});

	it('the purchase-updated listener does not re-buffer a 409 mismatch (no infinite retry)', async () => {
		const mod = await freshModule();
		const { bridge, fire } = makeBridge();
		h.iap = bridge;
		mod.initStorePurchaseSync();
		await tick();

		h.auth.isLoggedIn = true;
		h.auth.user = { id: 'user-b' };
		const err = await mismatch409();
		h.validateIap = vi.fn(async () => {
			throw err;
		});
		fire(purchase({ transactionId: 'tx-a', jws: 'jws-a' }));
		await tick();
		expect(h.validateIap).toHaveBeenCalledTimes(1);

		// A later flush must find an EMPTY buffer (the definitive rejection was
		// not re-buffered) — only the transparent heal may talk to the server.
		h.validateIap = vi.fn(async () => ({}));
		await mod.flushStorePurchases();
		expect(h.validateIap).not.toHaveBeenCalledWith(
			'ios',
			expect.objectContaining({ fetchToken: 'jws-a' })
		);
	});
});

describe('purchaseFromStore exclusivity guard', () => {
	const offer = {
		platform: 'ios' as const,
		product: { id: 'app.pendi.ai.monthly', displayPrice: '$10' } as never,
		introEligible: true
	};

	it('fails CLOSED when the fresh entitlement read never succeeded (dto null while logged in)', async () => {
		const mod = await freshModule();
		const { bridge } = makeBridge();
		h.iap = bridge;
		h.auth.isLoggedIn = true;
		h.auth.user = { id: 'user-b' };
		h.subscription.current = null; // hydrate() swallowed a failed first fetch

		await expect(mod.purchaseFromStore(offer)).rejects.toThrow(/verify your subscription/i);
		expect(bridge.purchase).not.toHaveBeenCalled();
	});

	it('opens the sheet normally once the fresh read succeeded and no method owns the sub', async () => {
		const mod = await freshModule();
		const { bridge } = makeBridge();
		h.iap = bridge;
		h.auth.isLoggedIn = true;
		h.auth.user = { id: 'user-b' };
		h.subscription.current = { aiEntitled: false, tier: 'free' };
		h.subscription.hasActivePaidSource = false;

		const res = await mod.purchaseFromStore(offer);
		expect(bridge.purchase).toHaveBeenCalledTimes(1);
		expect(res.outcome).toBe('cancelled');
	});
});
