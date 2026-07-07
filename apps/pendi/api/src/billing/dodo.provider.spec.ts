import { DodoBillingProvider } from '@pendi/billing';

/**
 * Status-mapping specs for the Dodo provider — the money-safety fix from the
 * PR #102 review: `onSubscriptionActive` hardcodes a `trialing` hint, so the
 * mapping must NOT let that hint mislabel an immediate PAID activation as a trial
 * (which would burn the customer's one free trial + deny a just-charged user).
 * The payload alone decides trial-vs-paid. Also checks Date→ISO normalization.
 */
function makeProvider() {
  // No API key → the SDK client is null; mapSubscription/buildEvent never use it.
  const config = { get: () => undefined } as never;
  const subs = {} as never;
  const users = { byDodoCustomerId: jest.fn() } as never;
  return new DodoBillingProvider(config, subs, users);
}

describe('DodoBillingProvider.buildEvent status mapping', () => {
  it('maps an immediate PAID activation to active, not trialing (ignores the hint)', async () => {
    const p = makeProvider();
    const evt = await p.buildEvent(
      {
        type: 'subscription.active',
        // Date-typed by the better-auth transform — must normalize, not crash.
        timestamp: new Date('2026-01-01T00:00:00.000Z'),
        data: {
          subscription_id: 'sub_1',
          status: 'active',
          trial_period_days: 0, // no trial…
          previous_billing_date: '2026-01-01T00:00:00.000Z', // …already charged
          next_billing_date: '2026-02-01T00:00:00.000Z',
          customer: { customer_id: 'cus_1' },
          metadata: { userId: 'u1' },
        },
      } as never,
      'trialing',
    );
    expect(evt?.status).toBe('active');
    expect(evt?.trialEndsAt).toBeUndefined();
    // Date-typed fields normalized to ISO strings before they can hit storage.
    expect(typeof evt?.expiresAt).toBe('string');
  });

  it('still maps a genuine trial (trial period, never charged) to trialing', async () => {
    const p = makeProvider();
    const evt = await p.buildEvent(
      {
        type: 'subscription.active',
        timestamp: '2026-01-01T00:00:00.000Z',
        data: {
          subscription_id: 'sub_2',
          status: 'active',
          trial_period_days: 7,
          previous_billing_date: null,
          next_billing_date: '2026-01-08T00:00:00.000Z',
          customer: { customer_id: 'cus_2' },
          metadata: { userId: 'u2' },
        },
      } as never,
      'trialing',
    );
    expect(evt?.status).toBe('trialing');
    expect(typeof evt?.trialEndsAt).toBe('string');
  });
});
