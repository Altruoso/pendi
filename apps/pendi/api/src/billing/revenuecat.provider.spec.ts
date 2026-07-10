import {
  RcReceiptRejectedError,
  RevenueCatBillingProvider,
} from '@pendi/billing';

/**
 * Receipt-submission specs (#100/#99): there is no client RC SDK — the Tauri
 * plugin talks StoreKit/Play directly — so `submitReceipt` is the ONE place
 * RevenueCat learns a purchase exists. It must post the receipt verbatim,
 * separate "bad receipt" (4xx → client's 400, never retried) from "RC is down"
 * (5xx → transient, reconcile still runs), and stay a no-op when unconfigured.
 */
function makeProvider(apiKey?: string) {
  const config = {
    get: (k: string) => (k === 'REVENUECAT_API_KEY' ? apiKey : undefined),
  } as never;
  return new RevenueCatBillingProvider(config);
}

function mockFetch(res: Partial<Response>) {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue({ text: async () => '', ...res } as Response);
}

afterEach(() => jest.restoreAllMocks());

describe('RevenueCatBillingProvider.submitReceipt', () => {
  it('POSTs app_user_id + fetch_token + product_id with the platform header', async () => {
    const fetchMock = mockFetch({ ok: true });
    await makeProvider('sk_test').submitReceipt('u1', {
      fetchToken: 'jws-token',
      platform: 'ios',
      productId: 'app.pendi.ai.monthly',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.revenuecat.com/v1/receipts');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-Platform']).toBe('ios');
    expect(JSON.parse(init.body as string)).toEqual({
      app_user_id: 'u1',
      fetch_token: 'jws-token',
      product_id: 'app.pendi.ai.monthly',
    });
  });

  it('sends android receipts under the android platform header', async () => {
    const fetchMock = mockFetch({ ok: true });
    await makeProvider('sk_test').submitReceipt('u2', {
      fetchToken: 'play-purchase-token',
      platform: 'android',
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Platform']).toBe(
      'android',
    );
    // Play token without a product id: the field is simply omitted.
    expect(JSON.parse(init.body as string)).toEqual({
      app_user_id: 'u2',
      fetch_token: 'play-purchase-token',
    });
  });

  it('validates macOS receipts through the ios pipeline', async () => {
    const fetchMock = mockFetch({ ok: true });
    await makeProvider('sk_test').submitReceipt('u3', {
      fetchToken: 'jws',
      platform: 'macos',
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Platform']).toBe('ios');
  });

  it('throws RcReceiptRejectedError on a 4xx (bad receipt — surfaces a 400, no retry)', async () => {
    mockFetch({ ok: false, status: 400, text: async () => 'invalid receipt' });
    await expect(
      makeProvider('sk_test').submitReceipt('u4', {
        fetchToken: 'garbled',
        platform: 'ios',
      }),
    ).rejects.toBeInstanceOf(RcReceiptRejectedError);
  });

  it('throws a plain error on a 5xx so callers treat it as transient', async () => {
    mockFetch({ ok: false, status: 503 });
    const err = await makeProvider('sk_test')
      .submitReceipt('u5', { fetchToken: 'jws', platform: 'ios' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(RcReceiptRejectedError);
  });

  it('is a no-op without an API key (unconfigured → reconcile alone decides)', async () => {
    const fetchMock = mockFetch({ ok: true });
    await makeProvider(undefined).submitReceipt('u6', {
      fetchToken: 'jws',
      platform: 'ios',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/**
 * Subscriber-state fidelity (reconcile-via-GET): the pull path must derive the
 * SAME lifecycle statuses the webhook path produces — trialing / grace /
 * canceled / refunded — instead of flattening everything to active/expired
 * (which erased graceUntil, mislabeled trials as paid, and could resurrect a
 * store refund through the reconcile override).
 */
describe('RevenueCatBillingProvider.getRemoteState', () => {
  const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString();
  const PAST = new Date(Date.now() - 5 * 86_400_000).toISOString();

  type RcSub = Record<string, unknown>;
  const subscriberBody = (sub?: RcSub, entOver: RcSub = {}) => ({
    subscriber: {
      entitlements: {
        pendi_ai: {
          expires_date: FUTURE,
          product_identifier: 'app.pendi.ai.monthly',
          store: 'app_store',
          ...entOver,
        },
      },
      subscriptions: sub ? { 'app.pendi.ai.monthly': sub } : {},
    },
  });

  const getState = (body: unknown, status = 200) => {
    mockFetch({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Partial<Response>);
    return makeProvider('sk_test').getRemoteState('u1');
  };

  it('returns null on a 404 (unknown subscriber)', async () => {
    await expect(getState(undefined, 404)).resolves.toBeNull();
  });

  it('maps a missing entitlement to expired', async () => {
    const evt = await getState({ subscriber: { entitlements: {} } });
    expect(evt?.status).toBe('expired');
  });

  it('maps a trial-period subscription to trialing with trialEndsAt', async () => {
    const evt = await getState(subscriberBody({ period_type: 'trial' }));
    expect(evt?.status).toBe('trialing');
    expect(evt?.trialEndsAt).toBe(FUTURE);
    expect(evt?.expiresAt).toBe(FUTURE);
  });

  it('maps a billing issue with an OPEN grace window to grace + graceUntil', async () => {
    const evt = await getState(
      subscriberBody(
        {
          billing_issues_detected_at: PAST,
          grace_period_expires_date: FUTURE,
        },
        // Grace often outlives the original expiry — grace must still win.
        { expires_date: PAST },
      ),
    );
    expect(evt?.status).toBe('grace');
    expect(evt?.graceUntil).toBe(FUTURE);
  });

  it('maps auto-renew OFF (unsubscribe_detected_at) to canceled with access kept', async () => {
    const evt = await getState(
      subscriberBody({ unsubscribe_detected_at: PAST }),
    );
    expect(evt?.status).toBe('canceled');
    expect(evt?.expiresAt).toBe(FUTURE);
  });

  it('maps refunded_at to refunded even with a future expiry', async () => {
    const evt = await getState(subscriberBody({ refunded_at: PAST }));
    expect(evt?.status).toBe('refunded');
  });

  it('maps a lapsed expiry (no open grace) to expired — even if unsubscribed or trial', async () => {
    const evt = await getState(
      subscriberBody(
        {
          period_type: 'trial',
          unsubscribe_detected_at: PAST,
          // Grace window that ALSO lapsed must not keep granting.
          billing_issues_detected_at: PAST,
          grace_period_expires_date: PAST,
        },
        { expires_date: PAST },
      ),
    );
    expect(evt?.status).toBe('expired');
  });

  it('maps a plain live subscription to active', async () => {
    const evt = await getState(subscriberBody({ period_type: 'normal' }));
    expect(evt?.status).toBe('active');
    expect(evt?.subId).toBe('app.pendi.ai.monthly');
    expect(evt?.store).toBe('app_store');
  });

  it('reports sandbox from the backing subscription (env isolation)', async () => {
    const evt = await getState(subscriberBody({ is_sandbox: true }));
    expect(evt?.environment).toBe('sandbox');
    const prod = await getState(subscriberBody({ is_sandbox: false }));
    expect(prod?.environment).toBe('production');
  });

  it('throws on a transient API failure (applyEvent releases → provider retries)', async () => {
    await expect(getState(undefined, 503)).rejects.toThrow('503');
  });
});
