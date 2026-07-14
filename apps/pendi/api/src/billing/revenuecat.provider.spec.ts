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
function makeProvider(
  apiKey?: string,
  publicKeys: { appstore?: string; playstore?: string } = {
    appstore: 'appl_pub',
    playstore: 'goog_pub',
  },
) {
  const env: Record<string, string | undefined> = {
    REVENUECAT_API_KEY: apiKey,
    REVENUECAT_APPSTORE_PUBLIC_KEY: publicKeys.appstore,
    REVENUECAT_PLAYSTORE_PUBLIC_KEY: publicKeys.playstore,
  };
  const config = { get: (k: string) => env[k] } as never;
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
    // Receipts authenticate with the PLATFORM app's public SDK key — RC
    // rejects secret keys on this endpoint (403 code 7243).
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer appl_pub',
    );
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
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer goog_pub',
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
    // macOS receipts are App Store receipts — App Store public key.
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer appl_pub',
    );
  });

  it('throws a transient (retryable) error when the platform public key is missing', async () => {
    const fetchMock = mockFetch({ ok: true });
    const err = await makeProvider('sk_test', { appstore: 'appl_pub' })
      .submitReceipt('u7', { fetchToken: 'play-token', platform: 'android' })
      .catch((e: unknown) => e);
    // Ops misconfig, not a bad receipt: plain Error (client keeps retrying),
    // never RcReceiptRejectedError (which would 400 and drop the purchase).
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(RcReceiptRejectedError);
    expect(fetchMock).not.toHaveBeenCalled();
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

  it('keeps the trial signal on a CANCELED-during-trial state (one-window verdict input)', async () => {
    // Auto-renew turned off mid-trial: status is canceled, but the period is
    // still an uncharged trial — trialEndsAt must survive so writeFromEvent
    // can run the one-trial-window verdict on the rewrite.
    const evt = await getState(
      subscriberBody({
        period_type: 'trial',
        unsubscribe_detected_at: PAST,
      }),
    );
    expect(evt?.status).toBe('canceled');
    expect(evt?.trialEndsAt).toBe(FUTURE);
  });

  it('maps refunded_at to refunded even with a future expiry', async () => {
    const evt = await getState(subscriberBody({ refunded_at: PAST }));
    expect(evt?.status).toBe('refunded');
  });

  it('maps a lapsed expiry WITH auto_resume_date to paused (Play pause in effect)', async () => {
    // A Play pause takes effect at period end: during the pause the sub reads
    // lapsed + auto_resume_date. Flattening it to expired would blind every
    // single-biller gate while the pause quietly resumes billing later.
    const evt = await getState(
      subscriberBody(
        { auto_resume_date: FUTURE, expires_date: PAST },
        { expires_date: PAST },
      ),
    );
    expect(evt?.status).toBe('paused');
    const resumed = await getState(
      subscriberBody({ expires_date: PAST }, { expires_date: PAST }),
    );
    expect(resumed?.status).toBe('expired');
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

  it('resolves a Play base-plan sub via product_plan_identifier (suffixed key)', async () => {
    // RC v1 reports the Play base plan SEPARATELY on the entitlement while the
    // subscriptions map keys Play subs `subscriptionId:basePlanId`. The bare-id
    // lookup missed the Play sub — losing its trial/sandbox/grace signals.
    const evt = await getState({
      subscriber: {
        entitlements: {
          pendi_ai: {
            expires_date: FUTURE,
            product_identifier: 'app.pendi.ai.monthly',
            product_plan_identifier: 'monthly',
            store: 'play_store',
          },
        },
        subscriptions: {
          'app.pendi.ai.monthly:monthly': {
            period_type: 'trial',
            is_sandbox: true,
            expires_date: FUTURE,
          },
        },
      },
    });
    expect(evt?.status).toBe('trialing');
    expect(evt?.environment).toBe('sandbox');
    // subId is the RESOLVED key, matching the product_id RC webhooks carry —
    // a bare id made every later Play webhook look like a NEW subscription.
    expect(evt?.subId).toBe('app.pendi.ai.monthly:monthly');
  });

  it('never reads the OTHER store sub sharing the bare id (cross-store chimera)', async () => {
    // An iOS product often shares the Play subscription's bare id: the Apple
    // sub sits at the UN-suffixed key. With the entitlement backed by Play,
    // the bare-id lookup read the APPLE sub's flags under the Play store label
    // — a sandboxed Apple trial stamped onto an expired Play entitlement.
    const evt = await getState({
      subscriber: {
        entitlements: {
          pendi_ai: {
            expires_date: PAST,
            product_identifier: 'app.pendi.ai.monthly',
            product_plan_identifier: 'monthly',
            store: 'play_store',
          },
        },
        subscriptions: {
          // The live Apple trial at the bare key must NOT back the Play ent.
          'app.pendi.ai.monthly': {
            period_type: 'trial',
            is_sandbox: true,
            expires_date: FUTURE,
          },
          'app.pendi.ai.monthly:monthly': {
            is_sandbox: false,
            expires_date: PAST,
          },
        },
      },
    });
    expect(evt?.status).toBe('expired');
    expect(evt?.environment).toBe('production');
    expect(evt?.subId).toBe('app.pendi.ai.monthly:monthly');
    // …and the live-but-granting-nothing Apple sub is surfaced, not silent.
    expect(evt?.unmappedLiveSub).toBe(true);
  });

  it('falls back to the bare id for legacy Play products (no suffixed key)', async () => {
    const evt = await getState({
      subscriber: {
        entitlements: {
          pendi_ai: {
            expires_date: FUTURE,
            product_identifier: 'legacy.monthly',
            product_plan_identifier: 'monthly',
            store: 'play_store',
          },
        },
        // Pre-2023 Play products are keyed WITHOUT the base plan suffix.
        subscriptions: { 'legacy.monthly': { is_sandbox: true } },
      },
    });
    expect(evt?.environment).toBe('sandbox');
    expect(evt?.subId).toBe('legacy.monthly');
  });

  it('flags unmappedLiveSub when a LIVE sub exists but the entitlement grants nothing', async () => {
    // Product never attached to the entitlement in the RC dashboard: the store
    // keeps charging while reconcile derives expired — must never be silent.
    const noEnt = await getState({
      subscriber: {
        entitlements: {},
        subscriptions: { 'app.pendi.ai.monthly': { expires_date: FUTURE } },
      },
    });
    expect(noEnt?.status).toBe('expired');
    expect(noEnt?.unmappedLiveSub).toBe(true);
    // A genuinely dead subscriber (nothing live) stays clean.
    const dead = await getState({
      subscriber: {
        entitlements: {},
        subscriptions: { 'app.pendi.ai.monthly': { expires_date: PAST } },
      },
    });
    expect(dead?.unmappedLiveSub).toBeUndefined();
    // A live sub that DOES back the entitlement stays clean too.
    const healthy = await getState(subscriberBody({ expires_date: FUTURE }));
    expect(healthy?.status).toBe('active');
    expect(healthy?.unmappedLiveSub).toBeUndefined();
  });

  it('flags multiStore when MORE THAN ONE live subscription backs the user', async () => {
    const body = subscriberBody({
      period_type: 'normal',
      expires_date: FUTURE,
    });
    (body.subscriber.subscriptions as Record<string, unknown>)[
      'app.pendi.other'
    ] = { expires_date: FUTURE };
    const evt = await getState(body);
    expect(evt?.multiStore).toBe(true);
    // A single live sub (the other one lapsed) reads clean.
    (body.subscriber.subscriptions as Record<string, unknown>)[
      'app.pendi.other'
    ] = { expires_date: PAST };
    const clean = await getState(body);
    expect(clean?.multiStore).toBeUndefined();
  });
});

/**
 * TRANSFER fan-out: RC moves a store sub between app_user_ids (a restore on a
 * device signed into a different account). It carries user ARRAYS instead of
 * app_user_id, so it must map to one event per affected user — losers expire,
 * gainers activate — instead of being dropped by the single-user guard.
 */
describe('RevenueCatBillingProvider.parseWebhook TRANSFER', () => {
  const parse = (event: Record<string, unknown>) =>
    makeProvider('sk_test').parseWebhook({ event });

  it('maps transferred_from to expired and transferred_to to active, per user', () => {
    const events = parse({
      type: 'TRANSFER',
      id: 'evt-1',
      store: 'APP_STORE',
      environment: 'PRODUCTION',
      transferred_from: ['user-old'],
      transferred_to: ['user-new'],
    });
    expect(Array.isArray(events)).toBe(true);
    const list = events as Array<Record<string, unknown>>;
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      provider: 'rc',
      userId: 'user-old',
      status: 'expired',
      eventId: 'evt-1:from:user-old',
      environment: 'production',
    });
    expect(list[1]).toMatchObject({
      userId: 'user-new',
      status: 'active',
      eventId: 'evt-1:to:user-new',
    });
    // Date-/subId-free by design: reconcile-via-GET fills the enriched state.
    expect(list[1].subId).toBeUndefined();
    expect(list[1].expiresAt).toBeUndefined();
    // The GAINER carries freshPurchase (a live sub moved onto the account — it
    // may lift sticky revocation); the LOSER must not.
    expect(list[1].freshPurchase).toBe(true);
    expect(list[0].freshPurchase).toBeUndefined();
  });

  it('filters RC anonymous ids (not Pendi users)', () => {
    const events = parse({
      type: 'TRANSFER',
      id: 'evt-2',
      transferred_from: ['$RCAnonymousID:abc123'],
      transferred_to: ['user-new'],
    });
    const list = events as Array<Record<string, unknown>>;
    expect(list).toHaveLength(1);
    expect(list[0].userId).toBe('user-new');
  });

  it('returns null when every side is anonymous (nothing to apply)', () => {
    expect(
      parse({
        type: 'TRANSFER',
        transferred_from: ['$RCAnonymousID:a'],
        transferred_to: ['$RCAnonymousID:b'],
      }),
    ).toBeNull();
  });

  it('marks a sandbox transfer as sandbox (env isolation drops it in prod)', () => {
    const events = parse({
      type: 'TRANSFER',
      environment: 'SANDBOX',
      transferred_to: ['user-new'],
    }) as Array<Record<string, unknown>>;
    expect(events[0].environment).toBe('sandbox');
  });

  it('normalizes the store to lowercase (webhooks send UPPERCASE, REST lowercase)', () => {
    // The persisted `store` drives management routing (store manage sheet vs the
    // emailed link), which matches lowercase; a webhook's UPPERCASE value must
    // be canonicalized here at the adapter edge, not leak through.
    const evt = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'INITIAL_PURCHASE',
        app_user_id: 'u1',
        product_id: 'app.pendi.ai.monthly',
        store: 'PLAY_STORE',
        environment: 'PRODUCTION',
      },
    }) as Record<string, unknown>;
    expect(evt.store).toBe('play_store');
    // TRANSFER fan-out normalizes it too.
    const moved = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'TRANSFER',
        id: 'evt-x',
        store: 'APP_STORE',
        transferred_to: ['user-new'],
      },
    }) as Array<Record<string, unknown>>;
    expect(moved[0].store).toBe('app_store');
  });

  it('still parses ordinary single-user events (guard order intact)', () => {
    const evt = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'RENEWAL',
        app_user_id: 'u1',
        environment: 'PRODUCTION',
      },
    });
    expect(evt).toMatchObject({ userId: 'u1', status: 'active' });
  });

  it('marks INITIAL_PURCHASE as a freshPurchase (lifts sticky revocation), never a RENEWAL', () => {
    const initial = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'INITIAL_PURCHASE',
        app_user_id: 'u1',
        product_id: 'app.pendi.ai.monthly',
        environment: 'PRODUCTION',
      },
    }) as Record<string, unknown>;
    expect(initial).toMatchObject({ status: 'active', freshPurchase: true });
    // A RENEWAL continues the SAME sub a refund revoked — it must stay sticky.
    const renewal = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'RENEWAL',
        app_user_id: 'u1',
        product_id: 'app.pendi.ai.monthly',
        environment: 'PRODUCTION',
      },
    }) as Record<string, unknown>;
    expect(renewal.freshPurchase).toBeUndefined();
    // …and a fresh purchase is not a reversal (it never clears the abuse flag).
    expect(initial.reversal).toBeUndefined();
  });

  it('keeps the trial signal on a CANCELLATION webhook inside the trial period', () => {
    const until = Date.now() + 3 * 86_400_000;
    const evt = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'CANCELLATION',
        app_user_id: 'u1',
        product_id: 'app.pendi.ai.monthly',
        period_type: 'TRIAL',
        cancel_reason: 'UNSUBSCRIBE',
        expiration_at_ms: until,
        environment: 'PRODUCTION',
      },
    }) as Record<string, unknown>;
    expect(evt.status).toBe('canceled');
    // The uncharged-trial signal survives the canceled status, so the server's
    // one-trial-window verdict still runs on the rewrite.
    expect(evt.trialEndsAt).toBe(new Date(until).toISOString());
  });

  it('maps a CUSTOMER_SUPPORT store refund to an immediate-revoke `refunded`', () => {
    // RevenueCat sends the reason as `cancel_reason` (NOT `cancellation_reason`),
    // so a store refund must map to `refunded` (revoke now + flag abuse), never
    // the graceful `canceled` a plain UNSUBSCRIBE gets. Regression guard for the
    // silent field-name bug where refunded users kept access to period end.
    const evt = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'CANCELLATION',
        app_user_id: 'u1',
        product_id: 'app.pendi.ai.monthly',
        cancel_reason: 'CUSTOMER_SUPPORT',
        environment: 'PRODUCTION',
      },
    }) as Record<string, unknown>;
    expect(evt.status).toBe('refunded');
  });

  it('keeps a plain UNSUBSCRIBE cancellation as a graceful `canceled`', () => {
    const evt = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'CANCELLATION',
        app_user_id: 'u1',
        product_id: 'app.pendi.ai.monthly',
        cancel_reason: 'UNSUBSCRIBE',
        environment: 'PRODUCTION',
      },
    }) as Record<string, unknown>;
    expect(evt.status).toBe('canceled');
  });

  it('maps TEMPORARY_ENTITLEMENT_GRANT to a time-bounded active', () => {
    const until = Date.now() + 86_400_000;
    const evt = makeProvider('sk_test').parseWebhook({
      event: {
        type: 'TEMPORARY_ENTITLEMENT_GRANT',
        app_user_id: 'u1',
        expiration_at_ms: until,
        environment: 'PRODUCTION',
      },
    });
    expect(evt).toMatchObject({
      userId: 'u1',
      status: 'active',
      expiresAt: new Date(until).toISOString(),
    });
  });
});

/**
 * Timeline enrichment (#131): the webhook path carries a normalized charge
 * amount (minor units) + currency + a faithful `timelineType`, so the per-user
 * feed can show "Renewal · $9.99" without a second lookup. Amount is
 * observability only — never read for entitlement.
 */
describe('RevenueCatBillingProvider.parseWebhook timeline enrichment', () => {
  const parse = (event: Record<string, unknown>) =>
    makeProvider('sk_test').parseWebhook({ event }) as Record<string, unknown>;

  it('normalizes purchased price (major → minor units) + currency + type', () => {
    const evt = parse({
      type: 'INITIAL_PURCHASE',
      app_user_id: 'u1',
      product_id: 'app.pendi.ai.monthly',
      price_in_purchased_currency: 9.99,
      currency: 'USD',
      environment: 'PRODUCTION',
    });
    expect(evt.amount).toBe(999);
    expect(evt.currency).toBe('USD');
    expect(evt.timelineType).toBe('purchase');
  });

  it('prefers purchased currency over the USD `price`, falling back when absent', () => {
    const both = parse({
      type: 'RENEWAL',
      app_user_id: 'u1',
      price: 10,
      price_in_purchased_currency: 8.5,
      currency: 'EUR',
      environment: 'PRODUCTION',
    });
    expect(both.amount).toBe(850);
    expect(both.timelineType).toBe('renewal');
    const usdOnly = parse({
      type: 'RENEWAL',
      app_user_id: 'u1',
      price: 12,
      environment: 'PRODUCTION',
    });
    expect(usdOnly.amount).toBe(1200);
  });

  it('omits amount on a non-charge event but still classifies the type', () => {
    const evt = parse({
      type: 'CANCELLATION',
      app_user_id: 'u1',
      cancel_reason: 'UNSUBSCRIBE',
      environment: 'PRODUCTION',
    });
    expect(evt.amount).toBeUndefined();
    expect(evt.timelineType).toBe('cancel');
  });

  it('gates amount+currency to charge-bearing rows even when a non-charge event echoes a price', () => {
    // A CANCELLATION/EXPIRATION can echo the plan price/currency; amount rides a
    // charge only (matching Dodo), and currency never appears without a figure —
    // so the timeline row shape is identical across providers.
    const evt = parse({
      type: 'CANCELLATION',
      app_user_id: 'u1',
      cancel_reason: 'UNSUBSCRIBE',
      price_in_purchased_currency: 9.99,
      currency: 'USD',
      environment: 'PRODUCTION',
    });
    expect(evt.amount).toBeUndefined();
    expect(evt.currency).toBeUndefined();
    expect(evt.timelineType).toBe('cancel');
  });

  it('classifies a store refund as `refund` regardless of the RC event type', () => {
    const evt = parse({
      type: 'CANCELLATION',
      app_user_id: 'u1',
      cancel_reason: 'CUSTOMER_SUPPORT',
      environment: 'PRODUCTION',
    });
    expect(evt.status).toBe('refunded');
    expect(evt.timelineType).toBe('refund');
  });
});
