import {
  entitlementHasActivePaidSource,
  type NormalizedSubEvent,
} from '@pendi/types';
import { EntitlementService } from '@pendi/billing';

/**
 * Unit specs for the canonical entitlement path — the money-safety invariants
 * that must hold with NO real provider (the #97 acceptance criteria): two-phase
 * idempotency, the deletion deny-list, sandbox isolation, fail-closed reads, and
 * access-code redemption. Everything is mocked; no DB / provider needed.
 */
function makeMocks() {
  return {
    subs: {
      get: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue(undefined),
      unsetSource: jest.fn().mockResolvedValue(undefined),
    },
    events: {
      claim: jest.fn().mockResolvedValue({ claimed: true, duplicate: false }),
      commit: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    },
    tombstones: {
      isDenied: jest.fn().mockResolvedValue(false),
      write: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(undefined),
    },
    ledger: {
      read: jest.fn().mockResolvedValue(null),
      markTrialStarted: jest.fn().mockResolvedValue(undefined),
      reset: jest.fn().mockResolvedValue(undefined),
      flagAbuse: jest.fn().mockResolvedValue(undefined),
      unflagAbuse: jest.fn().mockResolvedValue(undefined),
      hasConsumed: jest.fn().mockResolvedValue(false),
      hasAbuse: jest.fn().mockResolvedValue(false),
    },
    usage: {
      increment: jest.fn().mockResolvedValue(undefined),
      usageSince: jest.fn().mockResolvedValue(0),
    },
    codes: {
      getByCode: jest.fn().mockResolvedValue(null),
      tryClaimRedemption: jest.fn().mockResolvedValue(true),
    },
    billingCfg: {
      getBilling: jest.fn().mockResolvedValue(null),
      getLimits: jest.fn().mockResolvedValue(null),
    },
    users: { emailById: jest.fn().mockResolvedValue('user@example.com') },
    cache: {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
      // Entitlement-epoch counter (bumped on every bust); returns a number.
      incr: jest.fn().mockResolvedValue(1),
      setNx: jest.fn().mockResolvedValue(true),
      // Per-user apply lock: acquired by default so the paid-path specs proceed.
      tryAcquireLock: jest.fn().mockResolvedValue('acquired'),
    },
    realtime: { emitToUser: jest.fn(), emitToAdmins: jest.fn() },
    // #131 append-only per-user event timeline. Best-effort — the money path
    // never awaits it for correctness, only records after a successful persist.
    timeline: {
      append: jest.fn().mockResolvedValue(undefined),
      listByUser: jest.fn().mockResolvedValue([]),
    },
  };
}

function build(
  m: ReturnType<typeof makeMocks>,
  env: Record<string, string> = {},
  configured = true,
) {
  const config = { get: (k: string) => env[k] } as never;
  // `configured: true` → the paywall is live (the default the paid-path specs
  // assume). Pass `configured = false` to exercise self-hosted open-access.
  const providers = {
    comp: {
      configured: false,
      getRemoteState: jest.fn().mockResolvedValue(null),
    },
    rc: { configured, getRemoteState: jest.fn().mockResolvedValue(null) },
    dodo: {
      configured,
      getRemoteState: jest.fn().mockResolvedValue(null),
      cancel: jest.fn().mockResolvedValue(undefined),
      refund: jest.fn().mockResolvedValue(undefined),
    },
  } as never;
  return new EntitlementService(
    m.subs as never,
    m.events as never,
    m.tombstones as never,
    m.ledger as never,
    m.usage as never,
    m.codes as never,
    m.billingCfg as never,
    m.users as never,
    m.cache as never,
    m.realtime as never,
    config,
    providers,
    m.timeline as never,
  );
}

const activeEvent = (
  over: Partial<NormalizedSubEvent> = {},
): NormalizedSubEvent => ({
  provider: 'rc',
  userId: 'u1',
  status: 'active',
  expiresAt: '2999-01-01T00:00:00.000Z',
  eventId: 'evt-1',
  environment: 'production',
  ...over,
});

describe('EntitlementService.applyEvent', () => {
  it('writes the source, busts cache, commits, and emits on the happy path', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(activeEvent());
    expect(m.events.claim).toHaveBeenCalledWith('evt-1');
    expect(m.subs.upsert).toHaveBeenCalledTimes(1);
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.tier).toBe('paid');
    expect(m.cache.del).toHaveBeenCalledWith('entitlement:u1');
    expect(m.events.commit).toHaveBeenCalledWith('evt-1');
    expect(m.realtime.emitToUser).toHaveBeenCalledWith('u1', {
      type: 'subscription.changed',
    });
  });

  it('is a no-op on a duplicate event id (idempotency)', async () => {
    const m = makeMocks();
    m.events.claim.mockResolvedValue({ claimed: false, duplicate: true });
    const svc = build(m);
    await svc.applyEvent(activeEvent());
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(m.events.commit).not.toHaveBeenCalled();
  });

  it('releases the claim and rethrows when reconcile fails (→ 5xx retry)', async () => {
    const m = makeMocks();
    const svc = build(m);
    const providers = {
      rc: { getRemoteState: jest.fn().mockRejectedValue(new Error('boom')) },
    };
    // Swap in a throwing reconcile.
    (svc as unknown as { providers: unknown }).providers = providers;
    await expect(svc.applyEvent(activeEvent())).rejects.toThrow('boom');
    expect(m.events.release).toHaveBeenCalledWith('evt-1');
    expect(m.events.commit).not.toHaveBeenCalled();
  });

  it('drops a resurrecting event for a deleted user (deny-list)', async () => {
    const m = makeMocks();
    m.tombstones.isDenied.mockResolvedValue(true);
    const svc = build(m);
    await svc.applyEvent(activeEvent());
    expect(m.events.claim).not.toHaveBeenCalled();
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });

  it('drops a SANDBOX event for a non-allowlisted user in production', async () => {
    const m = makeMocks();
    const svc = build(m, { NODE_ENV: 'production' });
    await svc.applyEvent(activeEvent({ environment: 'sandbox' }));
    expect(m.events.claim).not.toHaveBeenCalled();
  });

  it('grants a SANDBOX event in production for a user on the RUNTIME allowlist (config:billing.sandboxUserIds)', async () => {
    const m = makeMocks();
    // Admin toggled "Allow sandbox" — no env var, no redeploy.
    m.billingCfg.getBilling.mockResolvedValue({ sandboxUserIds: ['u1'] });
    const svc = build(m, { NODE_ENV: 'production' });
    await svc.applyEvent(activeEvent({ environment: 'sandbox', userId: 'u1' }));
    expect(m.subs.upsert).toHaveBeenCalled();
  });

  it('the runtime allowlist is PER USER — a listed config never opens the gate for others', async () => {
    const m = makeMocks();
    m.billingCfg.getBilling.mockResolvedValue({ sandboxUserIds: ['u1'] });
    const svc = build(m, { NODE_ENV: 'production' });
    // u2 is not listed: their sandbox event must still be dropped even though
    // the allowlist is non-empty (pins exact-id matching, not mere presence).
    await svc.applyEvent(
      activeEvent({ environment: 'sandbox', userId: 'u2', eventId: 'evt-u2' }),
    );
    expect(m.events.claim).not.toHaveBeenCalled();
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });

  it('the env seed BILLING_SANDBOX_USER_IDS still allowlists without config', async () => {
    const m = makeMocks();
    const svc = build(m, {
      NODE_ENV: 'production',
      BILLING_SANDBOX_USER_IDS: 'u1,u2',
    });
    await svc.applyEvent(activeEvent({ environment: 'sandbox', userId: 'u1' }));
    expect(m.subs.upsert).toHaveBeenCalled();
  });

  it('revokes access WITHOUT flagging abuse on a refund', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(activeEvent({ status: 'refunded', eventId: 'evt-r' }));
    // A refund revokes access but NEVER brands the user an abuser — flagging is
    // the separate explicit adminBlock action.
    expect(m.ledger.flagAbuse).not.toHaveBeenCalled();
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(false); // refund → immediate revoke
  });

  it('does NOT let reconcile override a refund (the sub GET still reads active)', async () => {
    const m = makeMocks();
    const svc = build(m);
    // The real hazard: a refund is a payment-level event the subscription-state
    // GET does not reflect, so reconcile would pull back `active` and re-grant.
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(activeEvent({ status: 'active' }));
    (svc as unknown as { providers: unknown }).providers = {
      rc: { getRemoteState },
    };
    await svc.applyEvent(
      activeEvent({ status: 'refunded', eventId: 'evt-r2' }),
    );
    // Reconcile must be SKIPPED for a payment revocation…
    expect(getRemoteState).not.toHaveBeenCalled();
    // …so the refund stands: revoked, but NOT abuse-flagged.
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(false);
    expect(patch.sources.rc.status).toBe('refunded');
    expect(m.ledger.flagAbuse).not.toHaveBeenCalled();
  });

  it('honors a CANCELLATION webhook over a LAGGING reconcile-GET (same sub still healthy)', async () => {
    const m = makeMocks();
    const svc = build(m);
    // RC emits CANCELLATION the instant auto-renew flips, but its subscriber
    // GET can read the sub as trialing/active for a few seconds more. The
    // stale remote must not swallow the cancel — the 200 means RC never
    // redelivers it, so the record would sit trialing until expiry.
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(trialEvent({ subId: 'app.pendi.ai.monthly' }));
    (svc as unknown as { providers: unknown }).providers = {
      rc: { getRemoteState },
    };
    await svc.applyEvent(
      trialEvent({
        status: 'canceled',
        subId: 'app.pendi.ai.monthly',
        eventId: 'evt-cancel-lag',
        timelineType: 'cancel',
      }),
    );
    expect(getRemoteState).toHaveBeenCalled();
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.status).toBe('canceled');
    // Canceled ≠ revoked: access is kept until the period/trial ends…
    expect(patch.aiEntitled).toBe(true);
    // …and the cancel is logged faithfully, not deduped away as a re-affirmed
    // trialing row.
    expect(m.timeline.append).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'cancel', status: 'canceled' }),
    );
  });

  it('DOES flag abuse on a chargeback (dispute), the hostile reversal', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({ status: 'disputed', eventId: 'evt-cb' }),
    );
    // A chargeback is a fraud signal → flag the email (bars re-trial) AND revoke.
    expect(m.ledger.flagAbuse).toHaveBeenCalledWith('user@example.com');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(false);
  });

  it('keeps a disputed source revoked on a routine active webhook (no resurrection)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { rc: { status: 'disputed', subId: 'sub-1' } },
    });
    const svc = build(m);
    // A benign renewal/active webhook for the SAME sub must NOT restore access:
    // reconcile is skipped and nothing is written.
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(activeEvent({ status: 'active', subId: 'sub-1' }));
    (svc as unknown as { providers: unknown }).providers = {
      rc: { getRemoteState },
    };
    await svc.applyEvent(
      activeEvent({ status: 'active', subId: 'sub-1', eventId: 'evt-renew' }),
    );
    expect(getRemoteState).not.toHaveBeenCalled();
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(m.ledger.unflagAbuse).not.toHaveBeenCalled();
    expect(m.events.commit).toHaveBeenCalledWith('evt-renew');
  });

  it('clears the abuse flag ONLY on an explicit reversal (dispute won)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { rc: { status: 'disputed', subId: 'sub-1' } },
    });
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        status: 'active',
        subId: 'sub-1',
        reversal: true,
        eventId: 'evt-won',
      }),
    );
    expect(m.ledger.unflagAbuse).toHaveBeenCalledWith('user@example.com');
    expect(m.ledger.flagAbuse).not.toHaveBeenCalled();
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true); // reversal restores access
  });

  it('grants a genuinely new subscription (new subId) after a prior refund', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { rc: { status: 'refunded', subId: 'sub-old' } },
    });
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({ status: 'active', subId: 'sub-new', eventId: 'evt-new' }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    // A new purchase is not a reversal, so the abuse flag persists.
    expect(m.ledger.unflagAbuse).not.toHaveBeenCalled();
  });

  it('grants a FRESH store purchase over sticky revocation with the SAME product subId (rc), WITHOUT unflagging abuse', async () => {
    const m = makeMocks();
    // RC's subId is the PRODUCT id — identical for every purchase the user ever
    // makes — so the different-subId escape can never fire for a store
    // re-purchase. The freshPurchase flag (INITIAL_PURCHASE / TRANSFER-to) is
    // what proves the store took a new charge.
    m.subs.get.mockResolvedValue({
      sources: { rc: { status: 'refunded', subId: 'app.pendi.ai.monthly' } },
    });
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        status: 'active',
        subId: 'app.pendi.ai.monthly',
        freshPurchase: true,
        eventId: 'evt-fresh',
      }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.sources.rc.status).toBe('active');
    // A fresh purchase is NOT a reversal — the abuse flag must persist.
    expect(m.ledger.unflagAbuse).not.toHaveBeenCalled();
  });

  it('still drops a routine same-subId RENEWAL over sticky revocation, but alerts the admin (paying store user kept revoked)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { rc: { status: 'refunded', subId: 'app.pendi.ai.monthly' } },
    });
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        status: 'active',
        subId: 'app.pendi.ai.monthly',
        eventId: 'evt-renew-revoked',
      }),
    );
    // Sticky revocation holds: nothing written, event committed (no retry loop)…
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(m.events.commit).toHaveBeenCalledWith('evt-renew-revoked');
    // …but an operator is told the store may still be charging this user.
    expect(m.realtime.emitToAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'billing.alert',
        kind: 'store_sub_kept_revoked',
        userId: 'u1',
      }),
    );
  });

  it('does NOT reconcile a re-subscription against the stored (old) subId', async () => {
    const m = makeMocks();
    // Prior dodo source is the OLD, now-expired sub.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'expired', subId: 'sub-old' } },
    });
    const svc = build(m);
    // getRemoteState pulls the STORED subId (the old sub) and would clobber the
    // new activation with its expired state — it must be SKIPPED for a new sub.
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(
        activeEvent({ provider: 'dodo', status: 'expired', subId: 'sub-old' }),
      );
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState },
    };
    await svc.applyEvent(
      activeEvent({
        provider: 'dodo',
        status: 'active',
        subId: 'sub-new',
        eventId: 'evt-resub',
      }),
    );
    expect(getRemoteState).not.toHaveBeenCalled();
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.sources.dodo.subId).toBe('sub-new');
  });

  it('cancels a DUPLICATE new sub and keeps the current one (money-safety)', async () => {
    const m = makeMocks();
    // The user already has a live current sub.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'active', subId: 'sub-A' } },
    });
    const svc = build(m);
    const cancel = jest.fn().mockResolvedValue(undefined);
    // getRemoteState confirms the CURRENT (stored) sub is genuinely still active,
    // so the incoming second sub is a true duplicate (not a re-subscription).
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(
        activeEvent({ provider: 'dodo', status: 'active', subId: 'sub-A' }),
      );
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState, cancel },
    };
    await svc.applyEvent(
      activeEvent({
        provider: 'dodo',
        status: 'active',
        subId: 'sub-B',
        eventId: 'evt-dup',
        customerId: 'cus-1',
      }),
    );
    // The NEW (duplicate) sub is cancelled immediately; the record is untouched.
    expect(cancel).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus-1', subId: 'sub-B' },
      'immediate',
    );
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(m.events.commit).toHaveBeenCalledWith('evt-dup');
  });

  it('ignores a terminal event for a SUPERSEDED sub (no clobber of the live one)', async () => {
    const m = makeMocks();
    // Current sub is sub-B (live). A late cancel for the OLD sub-A arrives — it
    // must NOT overwrite the live sub and revoke the user.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'active', subId: 'sub-B' } },
    });
    const svc = build(m);
    const cancel = jest.fn();
    const getRemoteState = jest.fn();
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState, cancel },
    };
    await svc.applyEvent(
      activeEvent({
        provider: 'dodo',
        status: 'expired',
        subId: 'sub-A',
        eventId: 'evt-oldcancel',
      }),
    );
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(getRemoteState).not.toHaveBeenCalled();
    expect(m.events.commit).toHaveBeenCalledWith('evt-oldcancel');
  });

  it('adopts a new sub when the stored one is not really alive (legit re-subscription)', async () => {
    const m = makeMocks();
    // Record says active, but the provider says that stored sub is actually gone
    // — so the incoming sub is a real re-subscription, not a duplicate.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'active', subId: 'sub-old' } },
    });
    const svc = build(m);
    const cancel = jest.fn();
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(
        activeEvent({ provider: 'dodo', status: 'expired', subId: 'sub-old' }),
      );
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState, cancel },
    };
    await svc.applyEvent(
      activeEvent({
        provider: 'dodo',
        status: 'active',
        subId: 'sub-new',
        eventId: 'evt-legit',
      }),
    );
    expect(cancel).not.toHaveBeenCalled();
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.sources.dodo.subId).toBe('sub-new');
  });

  it('cancels the OLD dunning (grace) sub when adopting a fresh one (no recover-and-double-charge)', async () => {
    const m = makeMocks();
    // Current sub is dunning; a fresh working sub arrives.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'grace', subId: 'sub-A' } },
    });
    const svc = build(m);
    const cancel = jest.fn().mockResolvedValue(undefined);
    const getRemoteState = jest.fn();
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState, cancel },
    };
    await svc.applyEvent(
      activeEvent({
        provider: 'dodo',
        status: 'active',
        subId: 'sub-B',
        eventId: 'evt-grace',
        customerId: 'cus-1',
      }),
    );
    // The OLD failing sub is cancelled so a later recovery can't double-charge…
    expect(cancel).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus-1', subId: 'sub-A' },
      'immediate',
    );
    // …and the new working sub is adopted as canonical.
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.sources.dodo.subId).toBe('sub-B');
  });

  it('releases the claim and 5xx-retries when another event for the user is in-flight (per-user lock)', async () => {
    const m = makeMocks();
    // The lock is held by a concurrent event for the same user.
    m.cache.tryAcquireLock.mockResolvedValue('held');
    const svc = build(m);
    await expect(svc.applyEvent(activeEvent())).rejects.toThrow('contended');
    expect(m.events.release).toHaveBeenCalledWith('evt-1');
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(m.events.commit).not.toHaveBeenCalled();
  });

  it('processes lock-free (fails open) when the apply lock is unavailable (Valkey outage)', async () => {
    const m = makeMocks();
    // Valkey errored → the lock is 'unavailable'; we must still process the event
    // (the eventId claim is the per-event dedupe) rather than stranding it.
    m.cache.tryAcquireLock.mockResolvedValue('unavailable');
    const svc = build(m);
    await svc.applyEvent(activeEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(m.events.commit).toHaveBeenCalledWith('evt-1');
    // Never acquired the lock, so nothing to release.
    expect(m.cache.del).not.toHaveBeenCalledWith('billing:apply:u1');
  });
});

const trialEvent = (
  over: Partial<NormalizedSubEvent> = {},
): NormalizedSubEvent => ({
  provider: 'rc',
  userId: 'u1',
  status: 'trialing',
  expiresAt: '2999-01-01T00:00:00.000Z',
  trialEndsAt: '2999-01-01T00:00:00.000Z',
  customerId: 'cus-new',
  eventId: 'evt-trial',
  environment: 'production',
  ...over,
});

describe('EntitlementService one-window trial enforcement', () => {
  it('grants a genuine FIRST trial: full window + set-once window stamp', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(trialEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
    // The full 7-day window is granted, with the server-owned cutoff on the source.
    const remainingMs =
      Date.parse(patch.sources.rc.trialAccessUntil) - Date.now();
    expect(remainingMs).toBeGreaterThan(6.5 * 86_400_000);
    expect(remainingMs).toBeLessThanOrEqual(7 * 86_400_000);
    expect(m.ledger.markTrialStarted).toHaveBeenCalledWith(
      expect.objectContaining({
        identity: 'user@example.com',
        userId: 'u1',
        customerId: 'cus-new',
      }),
    );
  });

  it('withholds free access on a legacy consumedAt row (window long spent)', async () => {
    const m = makeMocks();
    // A legacy boolean row anchors the one window at its old consumedAt → spent.
    m.ledger.read.mockResolvedValue({
      incarnations: [],
      abuseFlag: false,
      consumedAt: '2020-01-01T00:00:00.000Z',
    });
    const svc = build(m);
    await svc.applyEvent(trialEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    // The trial source is written, but grants NO access until the first charge.
    expect(patch.sources.rc.status).toBe('trialing');
    expect(patch.sources.rc.noFreeTrial).toBe(true);
    expect(patch.sources.rc.trialAccessUntil).toBeUndefined();
    expect(patch.aiEntitled).toBe(false);
    // A spent identity must NOT move the set-once window stamp.
    expect(m.ledger.markTrialStarted).not.toHaveBeenCalled();
  });

  it('returning WITHIN the window resumes the ORIGINAL end (never a fresh 7 days)', async () => {
    const m = makeMocks();
    // The identity's one window opened 5 days ago → 2 days left, whoever returns.
    const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000).toISOString();
    m.ledger.read.mockResolvedValue({
      trialStartedAt: fiveDaysAgo,
      incarnations: [],
      abuseFlag: false,
      consumedAt: fiveDaysAgo,
    });
    const svc = build(m);
    await svc.applyEvent(trialEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
    expect(patch.aiEntitled).toBe(true);
    // The cutoff is EXACTLY the original window end: startedAt + 7d.
    expect(patch.sources.rc.trialAccessUntil).toBe(
      new Date(Date.parse(fiveDaysAgo) + 7 * 86_400_000).toISOString(),
    );
    // The stamp is set-once — a resume never re-stamps.
    expect(m.ledger.markTrialStarted).not.toHaveBeenCalled();
  });

  it('withholds free access AFTER the window (no trial ever again)', async () => {
    const m = makeMocks();
    m.ledger.read.mockResolvedValue({
      trialStartedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      incarnations: [],
      abuseFlag: false,
    });
    const svc = build(m);
    await svc.applyEvent(trialEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.noFreeTrial).toBe(true);
    expect(patch.sources.rc.trialAccessUntil).toBeUndefined();
    expect(patch.aiEntitled).toBe(false);
    expect(m.ledger.markTrialStarted).not.toHaveBeenCalled();
  });

  it('withholds free access on an abuse-flagged identity', async () => {
    const m = makeMocks();
    m.ledger.read.mockResolvedValue({
      incarnations: [],
      abuseFlag: true,
    });
    const svc = build(m);
    await svc.applyEvent(trialEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.noFreeTrial).toBe(true);
    expect(patch.aiEntitled).toBe(false);
    expect(m.ledger.markTrialStarted).not.toHaveBeenCalled();
  });

  it('withholds free access when the identity email cannot be resolved (fail closed)', async () => {
    const m = makeMocks();
    m.users.emailById.mockResolvedValue(null);
    const svc = build(m);
    await svc.applyEvent(trialEvent());
    const patch = m.subs.upsert.mock.calls[0][1];
    // Cannot verify the one-window ledger without the identity → no free trial.
    expect(patch.sources.rc.noFreeTrial).toBe(true);
    expect(patch.aiEntitled).toBe(false);
    expect(m.ledger.markTrialStarted).not.toHaveBeenCalled();
  });

  it('grants access once the repeat trialer is actually CHARGED (active)', async () => {
    const m = makeMocks();
    const svc = build(m);
    // The active event rebuilds the source without the marker → entitled.
    await svc.applyEvent(
      activeEvent({ status: 'active', eventId: 'evt-charged' }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
  });

  it('ALWAYS enumerates the trial-verdict keys so MERGE persistence clears stale flags', async () => {
    const m = makeMocks();
    // Persistence is a deep MERGE: a key OMITTED from the patch survives
    // forever. The first charge must therefore write noFreeTrial /
    // trialAccessUntil as explicit undefined (encoded NONE → deleted), or a
    // stale withheld verdict poisons the source for good.
    m.subs.get.mockResolvedValue({
      sources: {
        rc: {
          status: 'trialing',
          subId: 'app.pendi.ai.monthly',
          noFreeTrial: true,
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        status: 'active',
        subId: 'app.pendi.ai.monthly',
        eventId: 'evt-first-charge',
      }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(true);
    expect(Object.keys(patch.sources.rc)).toEqual(
      expect.arrayContaining(['noFreeTrial', 'trialAccessUntil']),
    );
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
    expect(patch.sources.rc.trialAccessUntil).toBeUndefined();
  });

  it('lets an admin trial reset actually work: an eligible re-trial clears the stale noFreeTrial', async () => {
    const m = makeMocks();
    // The stored source still carries the withheld verdict from a repeat trial;
    // support then wiped the ledger (admin "Reset trial"). The fresh trialing
    // event must re-run the verdict AND clear the stale flag — not leave a
    // poisoned trialing+noFreeTrial that denies the whole granted window.
    m.subs.get.mockResolvedValue({
      sources: {
        rc: {
          status: 'trialing',
          subId: 'app.pendi.ai.monthly',
          noFreeTrial: true,
        },
      },
    });
    m.ledger.read.mockResolvedValue(null); // ledger reset → eligible again
    const svc = build(m);
    await svc.applyEvent(
      trialEvent({ subId: 'app.pendi.ai.monthly', eventId: 'evt-retrial' }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
    expect(typeof patch.sources.rc.trialAccessUntil).toBe('string');
    expect(patch.aiEntitled).toBe(true);
    expect(m.ledger.markTrialStarted).toHaveBeenCalled();
  });

  it('withholds across a CANCEL-DURING-TRIAL rewrite (canceled + trialEndsAt runs the verdict)', async () => {
    const m = makeMocks();
    // The spent identity's withheld trial source is already stored; the user
    // turns auto-renew off mid-trial → the provider rewrites the source to
    // `canceled` with expiry = trial end. That rewrite must NOT mint free
    // access until the trial end (the exact one-window bypass).
    m.subs.get.mockResolvedValue({
      sources: {
        rc: {
          status: 'trialing',
          subId: 'app.pendi.ai.monthly',
          noFreeTrial: true,
        },
      },
    });
    m.ledger.read.mockResolvedValue({
      trialStartedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      incarnations: [],
      abuseFlag: false,
    });
    const svc = build(m);
    await svc.applyEvent(
      trialEvent({
        status: 'canceled',
        subId: 'app.pendi.ai.monthly',
        eventId: 'evt-cancel-trial',
      }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.status).toBe('canceled');
    expect(patch.sources.rc.noFreeTrial).toBe(true);
    expect(patch.aiEntitled).toBe(false);
  });

  it('carries the withheld verdict onto a canceled rewrite that LOST the trial signal', async () => {
    const m = makeMocks();
    // Defense in depth: even when the canceled event carries no trialEndsAt
    // (verdict cannot run), the prior same-sub flags travel with the rewrite
    // instead of silently dropping.
    m.subs.get.mockResolvedValue({
      sources: {
        rc: {
          status: 'trialing',
          subId: 'app.pendi.ai.monthly',
          noFreeTrial: true,
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent(
      trialEvent({
        status: 'canceled',
        subId: 'app.pendi.ai.monthly',
        trialEndsAt: undefined,
        eventId: 'evt-cancel-nosignal',
      }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.status).toBe('canceled');
    expect(patch.sources.rc.noFreeTrial).toBe(true);
    expect(patch.aiEntitled).toBe(false);
  });

  it('stamps the one window even when the FIRST observed state is already canceled', async () => {
    const m = makeMocks();
    // User cancels before the activation webhook lands: the first event we see
    // is canceled + an uncharged trial. The identity's single window must still
    // be stamped (or they could trial again later), and an eligible first-timer
    // keeps the free window they are entitled to.
    const svc = build(m);
    await svc.applyEvent(
      trialEvent({ status: 'canceled', eventId: 'evt-cancel-first' }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.status).toBe('canceled');
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
    expect(typeof patch.sources.rc.trialAccessUntil).toBe('string');
    expect(patch.aiEntitled).toBe(true); // first-timer keeps their one window
    expect(m.ledger.markTrialStarted).toHaveBeenCalledWith(
      expect.objectContaining({ identity: 'user@example.com', userId: 'u1' }),
    );
  });

  it('never lets a PAID cancel inherit withholding flags (paid period untouched)', async () => {
    const m = makeMocks();
    // A charged subscriber cancels at period end: no trial signal, no flags on
    // the prior ACTIVE source — access is kept until expiry, exactly as before.
    m.subs.get.mockResolvedValue({
      sources: {
        rc: {
          status: 'active',
          subId: 'app.pendi.ai.monthly',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        status: 'canceled',
        subId: 'app.pendi.ai.monthly',
        eventId: 'evt-paid-cancel',
      }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.status).toBe('canceled');
    expect(patch.sources.rc.noFreeTrial).toBeUndefined();
    expect(patch.aiEntitled).toBe(true);
  });

  it('keeps a returning Free user inside the window trial-ELIGIBLE with the original end', async () => {
    const m = makeMocks();
    const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000).toISOString();
    m.ledger.read.mockResolvedValue({
      trialStartedAt: fiveDaysAgo,
      incarnations: [],
      abuseFlag: false,
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.tier).toBe('free');
    // Still inside the one window → may resume the trial…
    expect(dto.trialEligible).toBe(true);
    // …and the surfaced end is the ORIGINAL window end, not now + 7d.
    expect(dto.trialEndsAt).toBe(
      new Date(Date.parse(fiveDaysAgo) + 7 * 86_400_000).toISOString(),
    );
  });

  it('reports a spent-window Free identity as NOT trial-eligible', async () => {
    const m = makeMocks();
    m.ledger.read.mockResolvedValue({
      trialStartedAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
      incarnations: [],
      abuseFlag: false,
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.trialEligible).toBe(false);
    expect(dto.trialEndsAt).toBeUndefined();
  });
});

describe('EntitlementService provider-agnostic lifecycle semantics', () => {
  const FUTURE = '2999-01-01T00:00:00.000Z';

  it('derives cancelAtPeriodEnd from a CANCELED store source (any provider)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: { rc: { status: 'canceled', subId: 'p1', expiresAt: FUTURE } },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.aiEntitled).toBe(true); // access kept until period end
    expect(dto.cancelAtPeriodEnd).toBe(true);
  });

  it('surfaces trialEndsAt for a STORE trial (earliest of provider end and window cutoff)', async () => {
    const m = makeMocks();
    const providerEnd = new Date(Date.now() + 6 * 86_400_000).toISOString();
    const windowEnd = new Date(Date.now() + 2 * 86_400_000).toISOString();
    m.subs.get.mockResolvedValue({
      tier: 'trial',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'trialing',
          subId: 'p1',
          expiresAt: providerEnd,
          trialAccessUntil: windowEnd,
        },
      },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    // The tighter server-owned one-window cutoff wins over the store's end.
    expect(dto.trialEndsAt).toBe(windowEnd);
  });

  it('points a STORE grace warning at the store, not the Dodo card portal', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'grace',
          subId: 'p1',
          store: 'play_store',
          graceUntil: FUTURE,
        },
      },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.billingWarning).toContain('Google Play');
    expect(dto.billingWarning).not.toContain('card');
  });

  it('keeps the card copy for a DODO grace', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: { dodo: { status: 'grace', subId: 's1', graceUntil: FUTURE } },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.billingWarning).toContain('card');
  });

  it('surfaces a PAST-period paused store sub through the DTO (owns billing, grants nothing)', async () => {
    const m = makeMocks();
    // A Play pause takes effect at period end, so during the pause the stored
    // rc source is paused with a LAPSED expiry — no access, but the method
    // still owns billing (the pause auto-resumes charging). The DTO must say
    // so, or every single-biller gate goes blind and a second method can open
    // a payment sheet.
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString();
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: {
        rc: {
          status: 'paused',
          subId: 'p1',
          store: 'play_store',
          expiresAt: past,
        },
      },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.aiEntitled).toBe(false);
    expect(dto.source).toBe('rc');
    expect(dto.status).toBe('paused');
    expect(dto.manageOn).toBe('android');
    // The shared client gate now fires on the real server-produced DTO — the
    // exact state billing.test.ts pins for entitlementHasActivePaidSource.
    expect(entitlementHasActivePaidSource(dto, Date.now())).toBe(true);
  });

  it('routes management to the store when the rc store was written UPPERCASE by a webhook', async () => {
    // RC webhooks report `store` UPPERCASE (PLAY_STORE / APP_STORE /
    // MAC_APP_STORE) but the REST subscriber API reports it lowercase. A source
    // last written by a webhook must still resolve manageOn to the store — NOT
    // 'web', which would offer the emailed management link instead of the
    // store's own manage sheet (the reported bug).
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const manageOnFor = async (store: string) => {
      const m = makeMocks();
      m.subs.get.mockResolvedValue({
        tier: 'paid',
        aiEntitled: true,
        sources: {
          rc: { status: 'active', subId: 'p1', store, expiresAt: future },
        },
      });
      return (await build(m).getEntitlement('u1')).manageOn;
    };
    expect(await manageOnFor('PLAY_STORE')).toBe('android');
    expect(await manageOnFor('APP_STORE')).toBe('ios');
    expect(await manageOnFor('MAC_APP_STORE')).toBe('ios');
    // Sanity: the lowercase REST forms still work.
    expect(await manageOnFor('play_store')).toBe('android');
    expect(await manageOnFor('app_store')).toBe('ios');
  });

  it('treats a PAST-period paused store sub as owning billing (server checkout 409 guard)', async () => {
    const m = makeMocks();
    const past = new Date(Date.now() - 3 * 86_400_000).toISOString();
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: {
        rc: {
          status: 'paused',
          subId: 'p1',
          store: 'play_store',
          expiresAt: past,
        },
      },
    });
    const svc = build(m);
    await expect(svc.hasActivePaidSource('u1')).resolves.toBe(true);
  });

  it('flags duplicateBilling from a live rc source with reconcile-detected multiStore', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'active',
          subId: 'p1',
          expiresAt: FUTURE,
          multiStore: true,
        },
      },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.duplicateBilling).toBe(true);
  });

  it('does NOT flag duplicateBilling off a stale multiStore on a dead source', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: { rc: { status: 'expired', subId: 'p1', multiStore: true } },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.duplicateBilling).toBe(false);
  });

  it('persists the reconcile-detected multiStore flag onto the rc source', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({ multiStore: true, eventId: 'evt-multi' }),
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.multiStore).toBe(true);
  });

  it('emits a duplicate_billing admin alert when a web+store overlap cannot be auto-resolved', async () => {
    const m = makeMocks();
    // Already paying via Dodo; a live store sub now arrives. We try to retire the
    // redundant web (Dodo) sub at period end — but the cancel FAILS, so the
    // overlap now needs a human and an admin alert fires. (A cleanly cancellable
    // overlap self-resolves silently — see the auto-cancel test above.)
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'active',
          subId: 's1',
          customerId: 'cus_1',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    (
      svc as unknown as { providers: { dodo: { cancel: jest.Mock } } }
    ).providers.dodo.cancel = jest
      .fn()
      .mockRejectedValue(new Error('dodo down'));
    await svc.applyEvent(activeEvent({ eventId: 'evt-dupbill' }));
    expect(m.realtime.emitToAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'billing.alert',
        kind: 'duplicate_billing',
        userId: 'u1',
      }),
    );
  });

  it('auto-cancels the redundant web sub on a web→store overlap (self-resolves, no alert)', async () => {
    const m = makeMocks();
    // We control the web (Dodo) sub, so a web→store overlap is retired at period
    // end automatically — never strand a charged user, and no admin alert (that
    // is reserved for an overlap we CANNOT resolve).
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'active',
          subId: 's1',
          customerId: 'cus_1',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent(activeEvent({ eventId: 'evt-dupcancel' }));
    expect(
      (svc as unknown as { providers: { dodo: { cancel: jest.Mock } } })
        .providers.dodo.cancel,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1' }),
      'period_end',
    );
    const alertCalls = m.realtime.emitToAdmins.mock.calls.filter(
      (c) => (c[0] as { type?: string })?.type === 'billing.alert',
    );
    expect(alertCalls).toHaveLength(0);
  });

  it('dedupes the duplicate_billing alert while the 24h lock is held', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'active',
          subId: 's1',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    // The apply lock acquires; the dupalert dedupe lock is already held.
    m.cache.tryAcquireLock.mockImplementation((key: string) =>
      Promise.resolve(
        key.startsWith('billing:dupalert:') ? 'held' : 'acquired',
      ),
    );
    const svc = build(m);
    // Make the web auto-cancel fail so the alert path is REACHED (then deduped).
    (
      svc as unknown as { providers: { dodo: { cancel: jest.Mock } } }
    ).providers.dodo.cancel = jest
      .fn()
      .mockRejectedValue(new Error('dodo down'));
    await svc.applyEvent(activeEvent({ eventId: 'evt-dupbill2' }));
    const alertCalls = m.realtime.emitToAdmins.mock.calls.filter(
      (c) => c[0]?.type === 'billing.alert',
    );
    expect(alertCalls).toHaveLength(0);
    // The routine refresh cue still fires.
    expect(m.realtime.emitToAdmins).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'billing.changed' }),
    );
  });

  it('raises store_unmapped_sub when a reconcile flags a live sub granting nothing', async () => {
    // A live store sub whose product is not attached to the RC entitlement:
    // reconcile writes expired (honest to the entitlement) but the store keeps
    // charging — an operator must see it, never just a provider log line.
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        eventId: 'evt-unmapped',
        status: 'expired',
        expiresAt: undefined,
        unmappedLiveSub: true,
      }),
    );
    expect(m.realtime.emitToAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'billing.alert',
        kind: 'store_unmapped_sub',
        userId: 'u1',
      }),
    );
  });

  it('dedupes the store_unmapped_sub alert while the 24h lock is held', async () => {
    const m = makeMocks();
    m.cache.tryAcquireLock.mockImplementation((key: string) =>
      Promise.resolve(
        key.startsWith('billing:unmappedalert:') ? 'held' : 'acquired',
      ),
    );
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({
        eventId: 'evt-unmapped-dedupe',
        status: 'expired',
        expiresAt: undefined,
        unmappedLiveSub: true,
      }),
    );
    const alertCalls = m.realtime.emitToAdmins.mock.calls.filter(
      (c) => c[0]?.type === 'billing.alert',
    );
    expect(alertCalls).toHaveLength(0);
  });
});

describe('EntitlementService.expireGraceSource', () => {
  const dodoProvider = (svc: EntitlementService, getRemoteState: jest.Mock) => {
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState },
    };
  };

  it('does NOT resurrect a source that went refunded during the reconcile window', async () => {
    const m = makeMocks();
    // A refund landed on the SAME sub while grace was lapsing (the race).
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'refunded', subId: 'sub-1' } },
    });
    const svc = build(m);
    dodoProvider(
      svc,
      jest
        .fn()
        .mockResolvedValue(
          activeEvent({ provider: 'dodo', status: 'active', subId: 'sub-1' }),
        ),
    );
    await svc.expireGraceSource('u1', 'dodo');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('expired');
    expect(patch.aiEntitled).toBe(false);
  });

  it('recovers a genuinely active (non-revoked) payer whose recovery webhook was lost', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'grace', subId: 'sub-1' } },
    });
    const svc = build(m);
    dodoProvider(
      svc,
      jest
        .fn()
        .mockResolvedValue(
          activeEvent({ provider: 'dodo', status: 'active', subId: 'sub-1' }),
        ),
    );
    await svc.expireGraceSource('u1', 'dodo');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('active');
    expect(patch.aiEntitled).toBe(true);
  });

  it('writes a PAUSED remote honestly instead of force-expiring it (self-heal)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'active', subId: 'sub-1' } },
    });
    const svc = build(m);
    // The lapsed local sub is actually PAUSED remotely with a future bound —
    // the honest state to store (isSourceActive grants it until the bound and
    // fails closed on a boundless pause), not a forced 'expired'.
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString();
    dodoProvider(
      svc,
      jest.fn().mockResolvedValue(
        activeEvent({
          provider: 'dodo',
          status: 'paused',
          subId: 'sub-1',
          expiresAt: until,
        }),
      ),
    );
    await svc.expireGraceSource('u1', 'dodo');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('paused');
    expect(patch.aiEntitled).toBe(true); // bounded pause: paid through `until`
  });

  it('leaves the source alone when the provider is UNREACHABLE (retry next tick, never false-expire)', async () => {
    const m = makeMocks();
    // A transient GET failure is NOT "provider says dead": expiring here would
    // drop the row out of the self-heal scan set for good, revoking a payer
    // over one hiccup. Leave it — the hourly cron retries.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'grace', subId: 'sub-1' } },
    });
    const svc = build(m);
    dodoProvider(svc, jest.fn().mockRejectedValue(new Error('provider down')));
    await expect(svc.expireGraceSource('u1', 'dodo')).resolves.toBeUndefined();
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });

  it('writes a remote GRACE window honestly over a lapsed live source (lost BILLING_ISSUE webhook)', async () => {
    const m = makeMocks();
    // The stored sub lapsed active (renewal webhook lost); the provider says
    // the store granted a billing-retry GRACE window that is still open. Write
    // that state — the store is granting access until graceUntil — instead of
    // force-expiring a user the store still serves.
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'active', subId: 'sub-1' } },
    });
    const svc = build(m);
    const graceUntil = new Date(Date.now() + 5 * 86_400_000).toISOString();
    dodoProvider(
      svc,
      jest.fn().mockResolvedValue(
        activeEvent({
          provider: 'dodo',
          status: 'grace',
          subId: 'sub-1',
          expiresAt: undefined,
          graceUntil,
        }),
      ),
    );
    await svc.expireGraceSource('u1', 'dodo');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('grace');
    expect(patch.aiEntitled).toBe(true); // granted until graceUntil
  });

  it('still closes a LAPSED grace window (grace-over-grace never rewrites)', async () => {
    const m = makeMocks();
    // The stored source is ALREADY grace and its window lapsed: a remote that
    // still reads grace (Dodo mints a fresh now+window graceUntil every GET)
    // must not roll the window forward forever — the cron closes it.
    m.subs.get.mockResolvedValue({
      sources: {
        dodo: {
          status: 'grace',
          subId: 'sub-1',
          graceUntil: new Date(Date.now() - 86_400_000).toISOString(),
        },
      },
    });
    const svc = build(m);
    dodoProvider(
      svc,
      jest.fn().mockResolvedValue(
        activeEvent({
          provider: 'dodo',
          status: 'grace',
          subId: 'sub-1',
          expiresAt: undefined,
          graceUntil: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        }),
      ),
    );
    await svc.expireGraceSource('u1', 'dodo');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('expired');
    expect(patch.aiEntitled).toBe(false);
  });

  it('expires (never resurrects) a deny-listed user even if the sub reads active', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'grace', subId: 'sub-1' } },
    });
    m.tombstones.isDenied.mockResolvedValue(true);
    const svc = build(m);
    dodoProvider(
      svc,
      jest
        .fn()
        .mockResolvedValue(
          activeEvent({ provider: 'dodo', status: 'active', subId: 'sub-1' }),
        ),
    );
    await svc.expireGraceSource('u1', 'dodo');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('expired');
    expect(patch.aiEntitled).toBe(false);
  });
});

describe('EntitlementService.isAiEntitled', () => {
  it('is fail-closed: no subscription record → not entitled', async () => {
    const m = makeMocks();
    const svc = build(m);
    await expect(svc.isAiEntitled('u1')).resolves.toBe(false);
    expect(m.cache.set).toHaveBeenCalledWith('entitlement:u1', '0', 60);
  });

  it('serves the cached value without hitting the DB', async () => {
    const m = makeMocks();
    m.cache.get.mockResolvedValue('1');
    const svc = build(m);
    await expect(svc.isAiEntitled('u1')).resolves.toBe(true);
    expect(m.subs.get).not.toHaveBeenCalled();
  });
});

describe('EntitlementService.redeemCode', () => {
  it('rejects an unknown code', async () => {
    const m = makeMocks();
    const svc = build(m);
    await expect(svc.redeemCode('u1', 'NOPE')).rejects.toThrow();
  });

  it('grants a comp source for a valid free_forever code', async () => {
    const m = makeMocks();
    m.codes.getByCode.mockResolvedValue({
      id: 'c1',
      code: 'REVIEW',
      kind: 'free_forever',
      redemptions: 0,
      revoked: false,
    });
    const svc = build(m);
    await svc.redeemCode('u1', 'REVIEW');
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.comp).toBeDefined();
    expect(patch.aiEntitled).toBe(true);
    expect(m.codes.tryClaimRedemption).toHaveBeenCalledWith('c1');
  });

  it('rejects when the atomic redemption claim loses (fully redeemed race)', async () => {
    const m = makeMocks();
    m.codes.getByCode.mockResolvedValue({
      id: 'c1',
      code: 'ONCE',
      kind: 'free_forever',
      redemptions: 1,
      maxRedemptions: 1,
      revoked: false,
    });
    // The atomic conditional UPDATE matched no row (already at the cap) → false.
    m.codes.tryClaimRedemption.mockResolvedValue(false);
    const svc = build(m);
    await expect(svc.redeemCode('u1', 'ONCE')).rejects.toThrow(
      'fully redeemed',
    );
    // No grant when the claim lost.
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });
});

describe('EntitlementService PR #102 review fixes', () => {
  it('cancels a webhook refund that carries NO subId, via the stored subId', async () => {
    const m = makeMocks();
    // A dashboard refund references a payment, not the subscription → no subId on
    // the event; the still-live sub must be cancelled via the stored canonical id.
    m.subs.get.mockResolvedValue({
      sources: {
        dodo: { status: 'active', subId: 'sub-1', customerId: 'cus-1' },
      },
    });
    const svc = build(m);
    const cancel = jest.fn().mockResolvedValue(undefined);
    (svc as unknown as { providers: unknown }).providers = { dodo: { cancel } };
    await svc.applyEvent(
      activeEvent({
        provider: 'dodo',
        status: 'refunded',
        subId: undefined,
        customerId: 'cus-1',
        eventId: 'evt-refund-nosub',
      }),
    );
    expect(cancel).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus-1', subId: 'sub-1' },
      'immediate',
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.dodo.status).toBe('refunded');
    expect(patch.aiEntitled).toBe(false);
  });

  it('reconcile skips its write when a webhook holds the apply lock (no clobber)', async () => {
    const m = makeMocks();
    m.cache.tryAcquireLock.mockResolvedValue('held');
    m.subs.get.mockResolvedValue({
      sources: { dodo: { status: 'refunded', subId: 'sub-1' } },
    });
    const svc = build(m);
    const getRemoteState = jest
      .fn()
      .mockResolvedValue(
        activeEvent({ provider: 'dodo', status: 'active', subId: 'sub-1' }),
      );
    (svc as unknown as { providers: unknown }).providers = {
      dodo: { getRemoteState },
    };
    await svc.reconcile('u1', 'dodo');
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });

  it('reports a withheld repeat trial as free + not entitled (tier and gate agree)', async () => {
    const m = makeMocks();
    // A trialing source flagged noFreeTrial grants nothing — the DTO must not say
    // {tier: trial} while aiEntitled is false (the contradiction the reviewer hit).
    m.subs.get.mockResolvedValue({
      tier: 'trial',
      aiEntitled: false,
      sources: {
        dodo: {
          status: 'trialing',
          subId: 'sub-1',
          noFreeTrial: true,
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    const dto = await svc.getEntitlement('u1');
    expect(dto.aiEntitled).toBe(false);
    expect(dto.tier).toBe('free');
  });
});

describe('EntitlementService open-access (payments unconfigured)', () => {
  it('reports the paywall as live only when a payment provider is configured', () => {
    expect(build(makeMocks()).billingActive).toBe(true); // rc configured
    expect(build(makeMocks(), {}, false).billingActive).toBe(false); // none
  });

  it('entitles everyone without touching the DB or cache', async () => {
    const m = makeMocks();
    const svc = build(m, {}, false);
    await expect(svc.isAiEntitled('u1')).resolves.toBe(true);
    expect(m.subs.get).not.toHaveBeenCalled();
    expect(m.cache.get).not.toHaveBeenCalled();
  });

  it('returns a fully-entitled view with nothing to manage', async () => {
    const m = makeMocks();
    const svc = build(m, {}, false);
    const dto = await svc.getEntitlement('u1');
    expect(dto.aiEntitled).toBe(true);
    expect(dto.tier).toBe('comp');
    expect(dto.manageOn).toBe('none');
    expect(m.subs.get).not.toHaveBeenCalled();
  });

  it('enforces no limits and meters nothing', async () => {
    const m = makeMocks();
    const svc = build(m, {}, false);
    await expect(svc.enforceRateLimit('u1')).resolves.toBeUndefined();
    await svc.recordTokens('u1', 5_000);
    expect(m.usage.increment).not.toHaveBeenCalled();
    expect(m.subs.get).not.toHaveBeenCalled();
  });

  it('hides the checkout UI (publicBillingConfig.enabled=false)', async () => {
    const m = makeMocks();
    const svc = build(m, {}, false);
    await expect(svc.publicBillingConfig()).resolves.toMatchObject({
      enabled: false,
    });
  });
});

// ── Admin actions (support + abuse prevention) ────────────────────────────────
// A record with one active PAID Dodo source, the state the admin actions target.
const dodoRec = () => ({
  tier: 'paid',
  aiEntitled: true,
  sources: {
    dodo: {
      status: 'active',
      subId: 'sub_1',
      customerId: 'cus_1',
      expiresAt: '2999-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z',
    },
  },
});

const dodoOf = (svc: EntitlementService) =>
  (
    svc as unknown as {
      providers: { dodo: { cancel: jest.Mock; refund: jest.Mock } };
    }
  ).providers.dodo;

describe('EntitlementService admin actions', () => {
  it('adminDisableAi expires the paid source, busts cache, and emits', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue(dodoRec());
    const svc = build(m);
    await svc.adminDisableAi('u1');
    expect(m.subs.upsert).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ aiEntitled: false }),
    );
    expect(m.cache.del).toHaveBeenCalledWith('entitlement:u1');
    expect(m.realtime.emitToUser).toHaveBeenCalledWith('u1', {
      type: 'subscription.changed',
    });
  });

  it('adminCancel(immediate) cancels at the provider AND expires locally', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue(dodoRec());
    const svc = build(m);
    await svc.adminCancel('u1', 'immediate');
    expect(dodoOf(svc).cancel).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus_1', subId: 'sub_1' },
      'immediate',
    );
    expect(m.subs.upsert).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ aiEntitled: false }),
    );
  });

  it('adminCancel(period_end) cancels at the provider but keeps access', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue(dodoRec());
    const svc = build(m);
    await svc.adminCancel('u1', 'period_end');
    expect(dodoOf(svc).cancel).toHaveBeenCalledWith(
      expect.objectContaining({ subId: 'sub_1' }),
      'period_end',
    );
    // No immediate local expiry ⇒ no expire-driven upsert.
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });

  it('adminRefund issues the Dodo refund and optimistically expires', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue(dodoRec());
    const svc = build(m);
    await svc.adminRefund('u1', { amount: 500, reason: 'support' });
    expect(dodoOf(svc).refund).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus_1', subId: 'sub_1' },
      { amount: 500, reason: 'support' },
    );
    expect(m.subs.upsert).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ aiEntitled: false }),
    );
  });

  it('adminRefund ALSO cancels the sub so a revoked user is never billed again', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue(dodoRec());
    const svc = build(m);
    await svc.adminRefund('u1');
    // Money-fairness: refund gives money back AND stops future billing.
    expect(dodoOf(svc).cancel).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus_1', subId: 'sub_1' },
      'immediate',
    );
  });

  it('adminRefund throws when the user has no Dodo subscription', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({ tier: 'free', aiEntitled: false });
    const svc = build(m);
    await expect(svc.adminRefund('u1')).rejects.toThrow();
  });

  it('adminBlock cancels, expires, deny-lists, and flags abuse', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue(dodoRec());
    const svc = build(m);
    await svc.adminBlock('u1', { reason: 'chargeback fraud' });
    expect(dodoOf(svc).cancel).toHaveBeenCalledWith(
      expect.objectContaining({ subId: 'sub_1' }),
      'immediate',
    );
    expect(m.tombstones.write).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ status: 'cancelled', abuseFlag: true }),
    );
    expect(m.ledger.flagAbuse).toHaveBeenCalledWith('user@example.com');
    expect(m.cache.del).toHaveBeenCalledWith('entitlement:u1');
  });

  it('adminUnblock clears the tombstone, unflags abuse, and reconciles', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({ tier: 'free', aiEntitled: false });
    const svc = build(m);
    await svc.adminUnblock('u1');
    expect(m.tombstones.clear).toHaveBeenCalledWith('u1');
    expect(m.ledger.unflagAbuse).toHaveBeenCalledWith('user@example.com');
    expect(m.cache.del).toHaveBeenCalledWith('entitlement:u1');
  });

  it('adminCancel on a TRUE DUPLICATE cancels the web sub, returns (no throw), and alerts the residue', async () => {
    const m = makeMocks();
    // Live Dodo AND live store sub — the alerts tab's one-click duplicate
    // resolution. The web cancel is a provider mutation, so this must RETURN
    // (the admin caller audits it), never mutate-then-throw; the store residue
    // surfaces as an admin alert instead of an inverted "cancel it there" 400.
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'active',
          subId: 'sub_1',
          customerId: 'cus_1',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
        rc: {
          status: 'active',
          subId: 'p1',
          store: 'app_store',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    await expect(svc.adminCancel('u1', 'period_end')).resolves.toBeDefined();
    expect(dodoOf(svc).cancel).toHaveBeenCalledWith(
      { userId: 'u1', customerId: 'cus_1', subId: 'sub_1' },
      'period_end',
    );
    expect(m.realtime.emitToAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'billing.alert',
        kind: 'store_sub_remains',
        userId: 'u1',
      }),
    );
  });

  it('adminCancel(immediate) on a STORE sub cuts local access then throws honestly', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'active',
          subId: 'p1',
          store: 'app_store',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    // Local access is cut NOW (reversible by reconcile)…
    await expect(svc.adminCancel('u1', 'immediate')).rejects.toThrow(
      /App Store \/ Google Play/,
    );
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.sources.rc.status).toBe('expired');
    expect(patch.aiEntitled).toBe(false);
  });

  it('adminCancel(period_end) on a STORE sub throws without touching the record', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'active',
          subId: 'p1',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    const err = (await svc
      .adminCancel('u1', 'period_end')
      .catch((e: unknown) => e)) as {
      message: string;
      getResponse: () => unknown;
    };
    expect(err.message).toMatch(/cancel it there/);
    // Machine-readable so the admin UI matches the code, never a blanket 400.
    expect(err.getResponse()).toMatchObject({
      code: 'STORE_CANCEL_UNAVAILABLE',
    });
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });

  it('adminCancel leaves a DEAD store source alone (no phantom throw)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: { rc: { status: 'expired', subId: 'p1' } },
    });
    const svc = build(m);
    await expect(svc.adminCancel('u1', 'period_end')).resolves.toBeDefined();
  });

  it('adminBlock on a LIVE store sub alerts store_sub_blocked and still blocks', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'active',
          subId: 'p1',
          store: 'play_store',
          expiresAt: '2999-01-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    await svc.adminBlock('u1');
    expect(m.realtime.emitToAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'billing.alert',
        kind: 'store_sub_blocked',
        userId: 'u1',
      }),
    );
    // The block itself still lands: expire + deny-list + abuse flag.
    expect(m.tombstones.write).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ abuseFlag: true }),
    );
    expect(m.ledger.flagAbuse).toHaveBeenCalledWith('user@example.com');
  });

  it('adminUnblock restores a still-valid comp grant (no provider to reconcile)', async () => {
    const m = makeMocks();
    // The block force-expired a free_forever comp; unblock must bring it back —
    // reconcile(dodo) alone (the old behavior) would leave a comp user revoked.
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: {
        comp: { status: 'expired', code: 'REVIEW', kind: 'free_forever' },
      },
    });
    const svc = build(m);
    await svc.adminUnblock('u1');
    const restore = m.subs.upsert.mock.calls.find(
      (c) => c[1]?.sources?.comp?.status === 'active',
    );
    expect(restore).toBeDefined();
    expect(restore?.[1].aiEntitled).toBe(true);
  });
});

describe('EntitlementService timeline (#131)', () => {
  it('appends one normalized row after a webhook applies (type/origin/amount)', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(
      activeEvent({ eventId: 'evt-buy', amount: 999, currency: 'usd' }),
    );
    expect(m.timeline.append).toHaveBeenCalledTimes(1);
    const row = m.timeline.append.mock.calls[0][0];
    expect(row).toMatchObject({
      userId: 'u1',
      provider: 'rc',
      type: 'purchase',
      status: 'active',
      origin: 'webhook',
      amount: 999,
      currency: 'usd',
      environment: 'production',
    });
    // Idempotency id keys on the TRANSITION (provider + concept + status + sub +
    // period), NOT the per-webhook eventId — so one cycle's several webhook
    // deliveries collapse to a single row.
    expect(row.id).toBe('u1:rc:purchase:active:na:2999-01-01T00:00:00.000Z');
  });

  it('collapses several webhook deliveries of ONE renewal cycle into a single timeline row', async () => {
    const m = makeMocks();
    const svc = build(m);
    // A Dodo renewal fans out into distinct webhook events (subscription.renewed,
    // then subscription.updated) — DIFFERENT eventIds, but the SAME normalized
    // transition (active renewal of the same sub in the same billing period).
    const base = {
      provider: 'dodo' as const,
      userId: 'u1',
      status: 'active' as const,
      subId: 'sub_1',
      expiresAt: '2027-02-01T00:00:00.000Z',
      environment: 'production' as const,
      amount: 1000,
      currency: 'usd',
      timelineType: 'renewal' as const,
    };
    await svc.applyEvent({
      ...base,
      eventId: 'dodo:subscription.renewed:sub_1:t1',
    });
    await svc.applyEvent({
      ...base,
      eventId: 'dodo:subscription.updated:sub_1:t1',
    });
    // Both are applied (distinct eventIds → not a claim-level replay), but they
    // resolve to the SAME timeline id, so the CREATE dedupe keeps just one row.
    expect(m.timeline.append).toHaveBeenCalledTimes(2);
    const [a, b] = m.timeline.append.mock.calls;
    expect(a[0].id).toBe(b[0].id);
    expect(a[0].id).toBe(
      'u1:dodo:renewal:active:sub_1:2027-02-01T00:00:00.000Z',
    );
  });

  it('does not append on a duplicate event id (replay dedupe at claim)', async () => {
    const m = makeMocks();
    m.events.claim.mockResolvedValue({ claimed: false, duplicate: true });
    const svc = build(m);
    await svc.applyEvent(activeEvent({ eventId: 'evt-buy' }));
    expect(m.timeline.append).not.toHaveBeenCalled();
  });

  it('never lets a timeline write break the money path', async () => {
    const m = makeMocks();
    m.timeline.append.mockRejectedValue(new Error('surreal down'));
    const svc = build(m);
    await expect(svc.applyEvent(activeEvent())).resolves.toBeUndefined();
    // The subscription still persisted and committed despite the capture failure.
    expect(m.subs.upsert).toHaveBeenCalledTimes(1);
    expect(m.events.commit).toHaveBeenCalledWith('evt-1');
  });

  it('reconcileLocal is a pure no-op when the record is not drifted', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: {},
    });
    const svc = build(m);
    await expect(svc.reconcileLocal('u1')).resolves.toBe(false);
    expect(m.subs.upsert).not.toHaveBeenCalled();
    expect(m.timeline.append).not.toHaveBeenCalled();
  });

  it('reconcileLocal heals a stale record toward the safe derived value + logs it', async () => {
    const m = makeMocks();
    // Stored says paid+entitled, but the only source has lapsed → summary is
    // free/not-entitled. A local recompute can only move flags toward safe.
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: { rc: { status: 'expired', subId: 'p1' } },
    });
    const svc = build(m);
    await expect(svc.reconcileLocal('u1')).resolves.toBe(true);
    expect(m.subs.upsert).toHaveBeenCalledTimes(1);
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(false);
    expect(patch.tier).toBe('free');
    expect(m.timeline.append).toHaveBeenCalledTimes(1);
    expect(m.timeline.append.mock.calls[0][0]).toMatchObject({
      type: 'reconciled',
      origin: 'reconcile',
    });
  });

  it('reconcileLocal skips when a webhook holds the apply lock', async () => {
    const m = makeMocks();
    m.cache.tryAcquireLock.mockResolvedValue('held');
    const svc = build(m);
    await expect(svc.reconcileLocal('u1')).resolves.toBe(false);
    expect(m.subs.get).not.toHaveBeenCalled();
    expect(m.subs.upsert).not.toHaveBeenCalled();
  });
});

describe('EntitlementService — Dodo partial events (money-safety)', () => {
  const storedActiveDodo = () => ({
    tier: 'paid' as const,
    aiEntitled: true,
    sources: {
      dodo: {
        status: 'active' as const,
        subId: 'sub_1',
        customerId: 'cus_1',
        expiresAt: '2999-01-01T00:00:00.000Z',
        cancelAtPeriodEnd: true,
      },
    },
  });

  it('a partial payment.succeeded merges STATUS ONLY — never wipes the stored period-end or cancel', async () => {
    // The confirmed corruption: a Payment payload run as a subscription wrote
    // expiresAt=undefined, and SurrealDB MERGE turns an explicit undefined into
    // NONE (deletes the field), leaving the sub active-with-no-expiry → granted
    // forever + invisible to the lapse cron. A partial event must OMIT the dates
    // it doesn't carry so MERGE keeps the stored ones.
    const m = makeMocks();
    m.subs.get.mockResolvedValue(storedActiveDodo());
    const svc = build(m);
    await svc.applyEvent({
      provider: 'dodo',
      userId: 'u1',
      status: 'active',
      subId: 'sub_1',
      eventId: 'dodo:payment.succeeded:pay_1:t1',
      environment: 'production',
      amount: 1000,
      currency: 'usd',
      partial: true,
      timelineSuppress: true,
    });
    const source = m.subs.upsert.mock.calls[0][1].sources.dodo;
    expect(source.status).toBe('active');
    // The period-end and cancel flag are NOT in the patch → MERGE keeps them.
    expect(Object.hasOwn(source, 'expiresAt')).toBe(false);
    expect(Object.hasOwn(source, 'cancelAtPeriodEnd')).toBe(false);
    expect(Object.hasOwn(source, 'trialEndsAt')).toBe(false);
    // The redundant charge delivery adds no timeline row (the lifecycle event owns it).
    expect(m.timeline.append).not.toHaveBeenCalled();
  });

  it('a partial dunning.recovered CLEARS a stale grace window (recovery ends grace)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'grace',
          subId: 'sub_1',
          expiresAt: '2999-01-01T00:00:00.000Z',
          graceUntil: '2020-01-01T00:00:00.000Z', // a now-past window
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent({
      provider: 'dodo',
      userId: 'u1',
      status: 'active',
      subId: 'sub_1',
      eventId: 'dodo:dunning.recovered:sub_1:t1',
      environment: 'production',
      timelineType: 'renewal',
      partial: true,
    });
    const source = m.subs.upsert.mock.calls[0][1].sources.dodo;
    expect(source.status).toBe('active');
    // graceUntil is explicitly cleared (present as undefined → MERGE deletes it),
    // so isSourceActive can't revoke via a stale graceUntil ?? expiresAt.
    expect(source.graceUntil).toBeUndefined();
    // …and the known period-end is left intact (not carried, so MERGE keeps it).
    expect(Object.hasOwn(source, 'expiresAt')).toBe(false);
  });

  it('carries the webhook timeline class across a reconcile so a renewal logs one correctly-typed row', async () => {
    // subscription.renewed reconciles to the authoritative sub; the reconcile
    // carries no type, so without preserving the event's class the row would
    // fall back to the heuristic and drop the amount. Same transition → keep it.
    const m = makeMocks();
    const svc = build(m);
    (svc as unknown as { providers: Record<string, unknown> }).providers = {
      dodo: {
        configured: true,
        getRemoteState: jest.fn().mockResolvedValue({
          provider: 'dodo',
          userId: 'u1',
          status: 'active',
          subId: 'sub_1',
          expiresAt: '2027-03-01T00:00:00.000Z',
          eventId: 'dodo-reconcile',
          environment: 'production',
        }),
      },
    };
    await svc.applyEvent({
      provider: 'dodo',
      userId: 'u1',
      status: 'active',
      subId: 'sub_1',
      expiresAt: '2027-03-01T00:00:00.000Z',
      eventId: 'dodo:subscription.renewed:sub_1:t1',
      environment: 'production',
      amount: 1000,
      currency: 'usd',
      timelineType: 'renewal',
    });
    expect(m.timeline.append).toHaveBeenCalledTimes(1);
    const row = m.timeline.append.mock.calls[0][0];
    expect(row.type).toBe('renewal');
    expect(row.amount).toBe(1000);
    expect(row.id).toBe(
      'u1:dodo:renewal:active:sub_1:2027-03-01T00:00:00.000Z',
    );
  });
});

describe('EntitlementService — timeline coherence with RevenueCat', () => {
  it('logs an UNCANCEL row for a Dodo re-enable (suppressed subscription.updated, canceled→active) — matching RC UNCANCELLATION', async () => {
    // Dodo signals "auto-renew re-enabled" as a suppress-flagged
    // subscription.updated with an active snapshot; without the un-cancel
    // carve-out the row would be swallowed while RC logs UNCANCELLATION.
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'canceled',
          subId: 'sub_1',
          cancelAtPeriodEnd: true,
          expiresAt: '2027-05-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent({
      provider: 'dodo',
      userId: 'u1',
      status: 'active',
      subId: 'sub_1',
      expiresAt: '2027-05-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      eventId: 'dodo:subscription.updated:sub_1:t1',
      environment: 'production',
      timelineSuppress: true,
    });
    expect(m.timeline.append).toHaveBeenCalledTimes(1);
    const row = m.timeline.append.mock.calls[0][0];
    expect(row.type).toBe('uncancel');
    expect(row.status).toBe('active');
    expect(row.fromStatus).toBe('canceled');
  });

  it('still suppresses a true re-affirmation (prior already active) — no spurious row', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        dodo: {
          status: 'active',
          subId: 'sub_1',
          expiresAt: '2027-05-01T00:00:00.000Z',
        },
      },
    });
    const svc = build(m);
    await svc.applyEvent({
      provider: 'dodo',
      userId: 'u1',
      status: 'active',
      subId: 'sub_1',
      expiresAt: '2027-05-01T00:00:00.000Z',
      eventId: 'dodo:payment.succeeded:pay_1:t1',
      environment: 'production',
      partial: true,
      timelineSuppress: true,
    });
    expect(m.timeline.append).not.toHaveBeenCalled();
  });
});
