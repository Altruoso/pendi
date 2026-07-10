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
