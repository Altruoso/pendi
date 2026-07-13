import {
  DodoBillingProvider,
  DodoOrphanedRevocationError,
} from '@pendi/billing';

/**
 * Status-mapping specs for the Dodo provider — the money-safety fix from the
 * PR #102 review: `onSubscriptionActive` hardcodes a `trialing` hint, so the
 * mapping must NOT let that hint mislabel an immediate PAID activation as a trial
 * (which would burn the customer's one free trial + deny a just-charged user).
 * The payload alone decides trial-vs-paid. Also checks Date→ISO normalization,
 * the flat-field payload families (dunning/payment/refund/dispute), eventId
 * synthesis, the first-charge-decline guard, and the orphaned-revocation throw.
 */
function makeProvider(
  over: { subsGet?: jest.Mock; byDodoCustomerId?: jest.Mock } = {},
) {
  // No API key → the SDK client is null; mapSubscription/buildEvent never use it.
  const config = { get: () => undefined } as never;
  const subs = {
    get: over.subsGet ?? jest.fn().mockResolvedValue(null),
  } as never;
  const users = {
    byDodoCustomerId: over.byDodoCustomerId ?? jest.fn(),
  } as never;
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

  it('keeps the trial signal when a still-running trial is CANCELED (auto-renew off)', async () => {
    const p = makeProvider();
    // cancel_at_next_billing_date mid-trial → status canceled, but the period
    // is still an uncharged trial: trialEndsAt must survive so the server's
    // one-trial-window verdict runs on the rewrite (cancel-during-trial must
    // not bypass noFreeTrial/trialAccessUntil).
    const evt = await p.buildEvent(
      {
        type: 'subscription.updated',
        timestamp: '2026-01-02T00:00:00.000Z',
        data: {
          subscription_id: 'sub_3',
          status: 'active',
          cancel_at_next_billing_date: true,
          trial_period_days: 7,
          previous_billing_date: null,
          next_billing_date: '2026-01-08T00:00:00.000Z',
          customer: { customer_id: 'cus_3' },
          metadata: { userId: 'u3' },
        },
      } as never,
      'active',
    );
    expect(evt?.status).toBe('canceled');
    expect(typeof evt?.trialEndsAt).toBe('string');
    expect(evt?.cancelAtPeriodEnd).toBe(true);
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

describe('DodoBillingProvider.buildEvent payload families', () => {
  it('resolves a DUNNING payload via its FLAT customer_id and maps it date-free', async () => {
    const byDodoCustomerId = jest.fn().mockResolvedValue('u9');
    const p = makeProvider({ byDodoCustomerId });
    const evt = await p.buildEvent(
      {
        type: 'dunning.started',
        timestamp: '2026-01-01T00:00:00.000Z',
        // DunningAttempt shape: flat customer_id + subscription_id, NO dates.
        data: {
          payload_type: 'DunningAttempt',
          customer_id: 'cus_9',
          subscription_id: 'sub_9',
          status: 'recovering',
          trigger_state: 'on_hold',
        },
      } as never,
      'grace',
    );
    expect(byDodoCustomerId).toHaveBeenCalledWith('cus_9');
    expect(evt?.userId).toBe('u9');
    expect(evt?.status).toBe('grace');
    // No provider dates → no fabricated expiry; only the bounded grace window
    // (reconcile-via-GET replaces this with the authoritative sub state).
    expect(evt?.expiresAt).toBeUndefined();
    expect(typeof evt?.graceUntil).toBe('string');
    expect(evt?.subId).toBe('sub_9');
  });

  it('maps dunning.recovered to active, date-free (reconcile fills the rest)', async () => {
    const p = makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u9'),
    });
    const evt = await p.buildEvent(
      {
        type: 'dunning.recovered',
        timestamp: '2026-01-02T00:00:00.000Z',
        data: {
          payload_type: 'DunningAttempt',
          customer_id: 'cus_9',
          subscription_id: 'sub_9',
          status: 'recovered',
          trigger_state: 'on_hold',
        },
      } as never,
      'active',
    );
    expect(evt?.status).toBe('active');
    expect(evt?.expiresAt).toBeUndefined();
  });

  it('synthesizes the eventId across id families (subscription > payment > refund > dispute)', async () => {
    const p = makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    });
    const ts = '2026-01-01T00:00:00.000Z';
    const refundEvt = await p.buildEvent(
      {
        type: 'refund.succeeded',
        timestamp: ts,
        data: {
          payload_type: 'Refund',
          refund_id: 'ref_1',
          payment_id: 'pay_1',
          customer: { customer_id: 'cus_1' },
        },
      } as never,
      'refunded',
    );
    // payment_id outranks refund_id; no subscription_id on a refund payload.
    expect(refundEvt?.eventId).toBe(`dodo:refund.succeeded:pay_1:${ts}`);
    const disputeEvt = await p.buildEvent(
      {
        type: 'dispute.opened',
        timestamp: ts,
        data: {
          payload_type: 'Dispute',
          dispute_id: 'dsp_1',
          customer: { customer_id: 'cus_1' },
        },
      } as never,
      'disputed',
    );
    expect(disputeEvt?.eventId).toBe(`dodo:dispute.opened:dsp_1:${ts}`);
  });

  it('THROWS on an unresolvable refunded/disputed user (orphaned revocation → Dodo retries)', async () => {
    const p = makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue(null),
    });
    const attempt = p.buildEvent(
      {
        type: 'refund.succeeded',
        timestamp: '2026-01-01T00:00:00.000Z',
        data: {
          payload_type: 'Refund',
          refund_id: 'ref_1',
          payment_id: 'pay_1',
          customer: { customer_id: 'cus_gone' },
        },
      } as never,
      'refunded',
    );
    await expect(attempt).rejects.toBeInstanceOf(DodoOrphanedRevocationError);
    const err = (await attempt.catch(
      (e: unknown) => e,
    )) as DodoOrphanedRevocationError;
    expect(err.eventId).toContain('pay_1');
    expect(err.detail).toContain('cus_gone');
  });

  it('keeps warn+null for an unresolvable NON-revocation event', async () => {
    const p = makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue(null),
    });
    const evt = await p.buildEvent(
      {
        type: 'subscription.renewed',
        timestamp: '2026-01-01T00:00:00.000Z',
        data: {
          subscription_id: 'sub_1',
          status: 'active',
          customer: { customer_id: 'cus_gone' },
        },
      } as never,
      'active',
    );
    expect(evt).toBeNull();
  });

  it('ignores payment.failed for a user with NO stored Dodo source (first-charge decline)', async () => {
    const subsGet = jest.fn().mockResolvedValue(null); // no subscription record
    const p = makeProvider({
      subsGet,
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    });
    const evt = await p.buildEvent(
      {
        type: 'payment.failed',
        timestamp: '2026-01-01T00:00:00.000Z',
        data: {
          payload_type: 'Payment',
          payment_id: 'pay_1',
          subscription_id: 'sub_1',
          status: 'failed',
          customer: { customer_id: 'cus_1' },
        },
      } as never,
      'grace',
    );
    expect(evt).toBeNull();
  });

  it('maps payment.failed to grace once a Dodo source is stored (dunning)', async () => {
    const subsGet = jest.fn().mockResolvedValue({
      sources: { dodo: { status: 'active', subId: 'sub_1' } },
    });
    const p = makeProvider({
      subsGet,
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    });
    const evt = await p.buildEvent(
      {
        type: 'payment.failed',
        timestamp: '2026-01-01T00:00:00.000Z',
        data: {
          payload_type: 'Payment',
          payment_id: 'pay_1',
          subscription_id: 'sub_1',
          status: 'failed',
          customer: { customer_id: 'cus_1' },
        },
      } as never,
      'grace',
    );
    expect(evt?.status).toBe('grace');
    expect(typeof evt?.graceUntil).toBe('string');
  });
});

describe('DodoBillingProvider.buildEvent timeline enrichment', () => {
  // Build a webhook of a given TYPE — purchase-vs-renewal is decided by the
  // webhook type, so the type is the interesting axis here.
  const evtOf = (
    type: string,
    data: Record<string, unknown> = {},
    hint = 'active',
  ) =>
    makeProvider().buildEvent(
      {
        type,
        timestamp: '2026-01-01T00:00:00.000Z',
        data: {
          subscription_id: 'sub_1',
          status: 'active',
          trial_period_days: 0,
          next_billing_date: '2026-02-01T00:00:00.000Z',
          customer: { customer_id: 'cus_1' },
          metadata: { userId: 'u1' },
          ...data,
        },
      } as never,
      hint as never,
    );

  it('classifies subscription.active as a PURCHASE even when previous_billing_date is set (rebuy after expiry)', async () => {
    // The reported bug: Dodo populates previous_billing_date on a new sub's
    // first charge too, so the old heuristic called a fresh rebuy a "renewal".
    // The webhook TYPE (subscription.active = a sub becoming active) is
    // authoritative, like RC's INITIAL_PURCHASE.
    const evt = await evtOf('subscription.active', {
      previous_billing_date: '2026-01-01T00:00:00.000Z', // has prior billing, yet still a purchase
      total_amount: 1000,
      currency: 'usd',
    });
    expect(evt?.timelineType).toBe('purchase');
    expect(evt?.amount).toBe(1000); // Dodo is already minor units — no ×100
    expect(evt?.currency).toBe('usd');
  });

  it('classifies subscription.renewed as a RENEWAL and keeps the amount', async () => {
    const evt = await evtOf('subscription.renewed', {
      previous_billing_date: '2026-01-01T00:00:00.000Z',
      recurring_pre_tax_amount: 850, // falls back when total_amount absent
      currency: 'eur',
    });
    expect(evt?.timelineType).toBe('renewal');
    expect(evt?.amount).toBe(850);
    expect(evt?.currency).toBe('eur');
  });

  it('suppresses the timeline row for the redundant re-affirmation deliveries', async () => {
    // payment.succeeded and the generic subscription.updated ride along with one
    // charge and re-assert an active state the lifecycle event already recorded;
    // they must not add a second (conflicting) timeline row.
    const pay = await evtOf('payment.succeeded', { total_amount: 1000 });
    expect(pay?.timelineSuppress).toBe(true);
    const upd = await evtOf('subscription.updated', {
      previous_billing_date: '2026-01-01T00:00:00.000Z',
    });
    expect(upd?.timelineSuppress).toBe(true);
    // Entitlement still applies them — only the timeline row is spared.
    expect(pay?.status).toBe('active');
  });

  it('a subscription.updated that CANCELS still records its transition (not suppressed)', async () => {
    // Dodo delivers a cancellation-scheduled as subscription.updated with the
    // canceled hint; only the redundant ACTIVE re-affirmations are suppressed.
    const evt = await evtOf(
      'subscription.updated',
      { cancel_at_next_billing_date: true },
      'canceled',
    );
    expect(evt?.status).toBe('canceled');
    expect(evt?.timelineType).toBe('cancel');
    expect(evt?.timelineSuppress).toBeUndefined();
  });

  it('omits amount + currency on a non-charge transition (cancel keeps no price)', async () => {
    const evt = await evtOf('subscription.cancellation_scheduled', {
      cancel_at_next_billing_date: true, // → canceled
      total_amount: 1000,
      currency: 'usd',
    });
    expect(evt?.timelineType).toBe('cancel');
    expect(evt?.amount).toBeUndefined();
    expect(evt?.currency).toBeUndefined();
  });
});
