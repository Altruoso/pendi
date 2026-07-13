import {
  DodoBillingProvider,
  DodoOrphanedRevocationError,
} from '@pendi/billing';

/**
 * Specs for the Dodo provider's FIRST-CLASS event mapping. Dodo is normalized
 * off the webhook TYPE (via the `DODO_EVENT` map) plus the payload's own
 * `payload_type` discriminant — exactly as RevenueCat is driven by its event
 * type — so there is no per-handler status hint to keep in sync.
 *
 * The two properties that matter most:
 *  1. Only a `"Subscription"` snapshot carries the billing dates and writes a
 *     FULL source; a Payment/Refund/Dispute/DunningAttempt payload is a
 *     `partial` status-only assertion that never fabricates period-end (so it
 *     can never delete a live `expiresAt` on MERGE).
 *  2. Timeline class is decided by the TYPE (subscription.active → purchase,
 *     subscription.renewed → renewal), never by `previous_billing_date` (which
 *     Dodo also sets on a new sub's first charge — the rebuy-logged-as-renewal
 *     bug).
 */
function makeProvider(
  over: { subsGet?: jest.Mock; byDodoCustomerId?: jest.Mock } = {},
) {
  // No API key → the SDK client is null; buildEvent never needs it.
  const config = { get: () => undefined } as never;
  const subs = {
    get: over.subsGet ?? jest.fn().mockResolvedValue(null),
  } as never;
  const users = {
    byDodoCustomerId: over.byDodoCustomerId ?? jest.fn(),
  } as never;
  return new DodoBillingProvider(config, subs, users);
}

/** A `"Subscription"` snapshot webhook (carries the billing dates). */
const subEvent = (type: string, data: Record<string, unknown> = {}) =>
  ({
    type,
    timestamp: '2026-01-01T00:00:00.000Z',
    data: {
      payload_type: 'Subscription',
      subscription_id: 'sub_1',
      status: 'active',
      trial_period_days: 0,
      next_billing_date: '2026-02-01T00:00:00.000Z',
      recurring_pre_tax_amount: 1000,
      currency: 'usd',
      customer: { customer_id: 'cus_1' },
      metadata: { userId: 'u1' },
      ...data,
    },
  }) as never;

describe('DodoBillingProvider — subscription status (read from the snapshot)', () => {
  it('maps an immediate PAID activation to active, not trialing', async () => {
    // A Date-typed timestamp (from the better-auth transform) must normalize.
    const evt = await makeProvider().buildEvent(
      subEvent('subscription.active', {
        timestamp: new Date('2026-01-01T00:00:00.000Z'),
        trial_period_days: 0, // no trial…
        previous_billing_date: '2026-01-01T00:00:00.000Z', // …already charged
      }),
    );
    expect(evt?.status).toBe('active');
    expect(evt?.trialEndsAt).toBeUndefined();
    expect(typeof evt?.expiresAt).toBe('string'); // Date→ISO before storage
  });

  it('maps a genuine trial (trial period, never charged) to trialing', async () => {
    const evt = await makeProvider().buildEvent(
      subEvent('subscription.active', {
        trial_period_days: 7,
        previous_billing_date: null,
        next_billing_date: '2026-01-08T00:00:00.000Z',
      }),
    );
    expect(evt?.status).toBe('trialing');
    expect(typeof evt?.trialEndsAt).toBe('string');
  });

  it('keeps the trial signal when a still-running trial is CANCELED (auto-renew off)', async () => {
    // cancel_at_next_billing_date mid-trial → canceled, but the period is still
    // an uncharged trial: trialEndsAt must survive so the one-trial-window
    // verdict runs on the rewrite (cancel-during-trial must not bypass it).
    const evt = await makeProvider().buildEvent(
      subEvent('subscription.updated', {
        cancel_at_next_billing_date: true,
        trial_period_days: 7,
        previous_billing_date: null,
      }),
    );
    expect(evt?.status).toBe('canceled');
    expect(typeof evt?.trialEndsAt).toBe('string');
    expect(evt?.cancelAtPeriodEnd).toBe(true);
  });

  it('maps on_hold → grace and the terminal statuses → expired', async () => {
    const hold = await makeProvider().buildEvent(
      subEvent('subscription.on_hold', { status: 'on_hold' }),
    );
    expect(hold?.status).toBe('grace');
    for (const s of ['cancelled', 'expired', 'failed']) {
      const evt = await makeProvider().buildEvent(
        subEvent('subscription.expired', { status: s }),
      );
      expect(evt?.status).toBe('expired');
    }
  });
});

describe('DodoBillingProvider — payload_type discrimination (partial vs snapshot)', () => {
  it('a Subscription snapshot is a FULL event (not partial, carries period-end)', async () => {
    const evt = await makeProvider().buildEvent(
      subEvent('subscription.renewed'),
    );
    expect(evt?.partial).toBeUndefined();
    expect(typeof evt?.expiresAt).toBe('string');
    expect(evt?.cancelAtPeriodEnd).toBe(false);
  });

  it('payment.succeeded (Payment payload) is PARTIAL — status only, no fabricated period-end', async () => {
    // The root-cause fix: a Payment object has no next_billing_date, so mapping
    // it as a subscription used to write expiresAt=undefined → MERGE DELETED the
    // stored period-end → the sub granted forever. A partial event never writes
    // the dates it doesn't carry.
    const evt = await makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    }).buildEvent({
      type: 'payment.succeeded',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        payload_type: 'Payment',
        payment_id: 'pay_1',
        subscription_id: 'sub_1',
        status: 'succeeded',
        total_amount: 1000,
        currency: 'usd',
        customer: { customer_id: 'cus_1' },
      },
    } as never);
    expect(evt?.partial).toBe(true);
    expect(evt?.status).toBe('active');
    expect(evt?.expiresAt).toBeUndefined();
    expect(evt?.currentPeriodEnd).toBeUndefined();
    // still a charge → amount rides for the timeline (row itself is suppressed)
    expect(evt?.amount).toBe(1000);
    expect(evt?.timelineSuppress).toBe(true);
  });

  it('dunning.recovered (DunningAttempt payload) is PARTIAL active, date-free', async () => {
    const evt = await makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u9'),
    }).buildEvent({
      type: 'dunning.recovered',
      timestamp: '2026-01-02T00:00:00.000Z',
      data: {
        payload_type: 'DunningAttempt',
        customer_id: 'cus_9',
        subscription_id: 'sub_9',
        status: 'recovered',
      },
    } as never);
    expect(evt?.partial).toBe(true);
    expect(evt?.status).toBe('active');
    expect(evt?.expiresAt).toBeUndefined();
    expect(evt?.timelineType).toBe('renewal');
  });

  it('dispute.won (Dispute payload) is PARTIAL active + reversal (lifts a sticky source)', async () => {
    const evt = await makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    }).buildEvent({
      type: 'dispute.won',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        payload_type: 'Dispute',
        dispute_id: 'dsp_1',
        customer: { customer_id: 'cus_1' },
      },
    } as never);
    expect(evt?.partial).toBe(true);
    expect(evt?.status).toBe('active');
    expect(evt?.reversal).toBe(true);
    expect(evt?.timelineType).toBe('uncancel');
    expect(evt?.expiresAt).toBeUndefined();
  });

  it('falls back to a snapshot when payload_type is absent but the dates are present', async () => {
    // Older payloads / a reconcile-retrieved subscription omit payload_type.
    const evt = await makeProvider().buildEvent({
      type: 'subscription.renewed',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        subscription_id: 'sub_1',
        status: 'active',
        next_billing_date: '2026-02-01T00:00:00.000Z',
        customer: { customer_id: 'cus_1' },
        metadata: { userId: 'u1' },
      },
    } as never);
    expect(evt?.partial).toBeUndefined();
    expect(typeof evt?.expiresAt).toBe('string');
  });
});

describe('DodoBillingProvider — timeline classification (type-driven)', () => {
  it('classifies subscription.active as PURCHASE even when previous_billing_date is set (rebuy)', async () => {
    // Dodo populates previous_billing_date on a new sub's first charge too, so
    // the TYPE — not that field — decides purchase-vs-renewal (RC's
    // INITIAL_PURCHASE vs RENEWAL).
    const evt = await makeProvider().buildEvent(
      subEvent('subscription.active', {
        previous_billing_date: '2026-01-01T00:00:00.000Z',
        recurring_pre_tax_amount: 1000,
      }),
    );
    expect(evt?.timelineType).toBe('purchase');
    expect(evt?.amount).toBe(1000); // Dodo is already minor units — no ×100
    expect(evt?.currency).toBe('usd');
  });

  it('classifies subscription.renewed as RENEWAL and subscription.plan_changed as PRODUCT_CHANGE', async () => {
    const renew = await makeProvider().buildEvent(
      subEvent('subscription.renewed', {
        previous_billing_date: '2026-01-01T00:00:00.000Z',
      }),
    );
    expect(renew?.timelineType).toBe('renewal');
    const changed = await makeProvider().buildEvent(
      subEvent('subscription.plan_changed'),
    );
    expect(changed?.timelineType).toBe('product_change');
  });

  it('suppresses the row for the redundant active re-affirmations, but not a cancel', async () => {
    const upd = await makeProvider().buildEvent(
      subEvent('subscription.updated'),
    );
    expect(upd?.status).toBe('active');
    expect(upd?.timelineSuppress).toBe(true);
    // A subscription.updated that SCHEDULES a cancel is a real transition — not
    // suppressed; its class defers to the capture heuristic (status → cancel).
    const cancel = await makeProvider().buildEvent(
      subEvent('subscription.updated', { cancel_at_next_billing_date: true }),
    );
    expect(cancel?.status).toBe('canceled');
    expect(cancel?.timelineSuppress).toBeUndefined();
  });

  it('classifies subscription.cancellation_scheduled → cancel with no charge amount', async () => {
    const evt = await makeProvider().buildEvent(
      subEvent('subscription.cancellation_scheduled', {
        cancel_at_next_billing_date: true,
        recurring_pre_tax_amount: 1000,
      }),
    );
    expect(evt?.status).toBe('canceled');
    expect(evt?.timelineType).toBe('cancel');
    expect(evt?.amount).toBeUndefined();
    expect(evt?.currency).toBeUndefined();
  });
});

describe('DodoBillingProvider — resolution, ids, and guards', () => {
  it('resolves a DUNNING payload via its FLAT customer_id and maps it date-free', async () => {
    const byDodoCustomerId = jest.fn().mockResolvedValue('u9');
    const evt = await makeProvider({ byDodoCustomerId }).buildEvent({
      type: 'dunning.started',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        payload_type: 'DunningAttempt',
        customer_id: 'cus_9',
        subscription_id: 'sub_9',
        status: 'recovering',
      },
    } as never);
    expect(byDodoCustomerId).toHaveBeenCalledWith('cus_9');
    expect(evt?.userId).toBe('u9');
    expect(evt?.status).toBe('grace');
    expect(evt?.expiresAt).toBeUndefined(); // no dates → no fabricated expiry
    expect(typeof evt?.graceUntil).toBe('string'); // only the bounded window
    expect(evt?.subId).toBe('sub_9');
  });

  it('synthesizes the eventId across id families (payment > refund; dispute)', async () => {
    const p = makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    });
    const ts = '2026-01-01T00:00:00.000Z';
    const refundEvt = await p.buildEvent({
      type: 'refund.succeeded',
      timestamp: ts,
      data: {
        payload_type: 'Refund',
        refund_id: 'ref_1',
        payment_id: 'pay_1',
        customer: { customer_id: 'cus_1' },
      },
    } as never);
    // payment_id outranks refund_id; no subscription_id on a refund payload.
    expect(refundEvt?.eventId).toBe(`dodo:refund.succeeded:pay_1:${ts}`);
    expect(refundEvt?.status).toBe('refunded');
    const disputeEvt = await p.buildEvent({
      type: 'dispute.opened',
      timestamp: ts,
      data: {
        payload_type: 'Dispute',
        dispute_id: 'dsp_1',
        customer: { customer_id: 'cus_1' },
      },
    } as never);
    expect(disputeEvt?.eventId).toBe(`dodo:dispute.opened:dsp_1:${ts}`);
    expect(disputeEvt?.status).toBe('disputed');
  });

  it('THROWS on an unresolvable refunded/disputed user (orphaned revocation → Dodo retries)', async () => {
    const p = makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue(null),
    });
    const attempt = p.buildEvent({
      type: 'refund.succeeded',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        payload_type: 'Refund',
        refund_id: 'ref_1',
        payment_id: 'pay_1',
        customer: { customer_id: 'cus_gone' },
      },
    } as never);
    await expect(attempt).rejects.toBeInstanceOf(DodoOrphanedRevocationError);
    const err = (await attempt.catch(
      (e: unknown) => e,
    )) as DodoOrphanedRevocationError;
    expect(err.eventId).toContain('pay_1');
    expect(err.detail).toContain('cus_gone');
  });

  it('keeps warn+null for an unresolvable NON-revocation event', async () => {
    const evt = await makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue(null),
    }).buildEvent(subEvent('subscription.renewed', { metadata: null }));
    expect(evt).toBeNull();
  });

  it('ignores an informational (unmapped) event type', async () => {
    const evt = await makeProvider({
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    }).buildEvent(subEvent('subscription.trial_ending'));
    expect(evt).toBeNull();
  });

  it('ignores payment.failed for a user with NO stored Dodo source (first-charge decline)', async () => {
    const evt = await makeProvider({
      subsGet: jest.fn().mockResolvedValue(null), // no subscription record
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    }).buildEvent({
      type: 'payment.failed',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        payload_type: 'Payment',
        payment_id: 'pay_1',
        subscription_id: 'sub_1',
        status: 'failed',
        customer: { customer_id: 'cus_1' },
      },
    } as never);
    expect(evt).toBeNull();
  });

  it('maps payment.failed to a PARTIAL grace once a Dodo source is stored (dunning)', async () => {
    const evt = await makeProvider({
      subsGet: jest.fn().mockResolvedValue({
        sources: { dodo: { status: 'active', subId: 'sub_1' } },
      }),
      byDodoCustomerId: jest.fn().mockResolvedValue('u1'),
    }).buildEvent({
      type: 'payment.failed',
      timestamp: '2026-01-01T00:00:00.000Z',
      data: {
        payload_type: 'Payment',
        payment_id: 'pay_1',
        subscription_id: 'sub_1',
        status: 'failed',
        customer: { customer_id: 'cus_1' },
      },
    } as never);
    expect(evt?.status).toBe('grace');
    expect(evt?.partial).toBe(true);
    expect(typeof evt?.graceUntil).toBe('string');
    expect(evt?.expiresAt).toBeUndefined();
  });
});
