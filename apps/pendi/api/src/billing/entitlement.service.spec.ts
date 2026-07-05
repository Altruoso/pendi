import type { NormalizedSubEvent } from '@pendi/types';
import { EntitlementService } from './entitlement.service';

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
    tombstones: { isDenied: jest.fn().mockResolvedValue(false) },
    ledger: {
      markConsumed: jest.fn().mockResolvedValue(undefined),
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
      incrementRedemption: jest.fn().mockResolvedValue(undefined),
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
    },
    realtime: { emitToUser: jest.fn() },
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

  it('flags abuse (deletion-surviving) on a refund', async () => {
    const m = makeMocks();
    const svc = build(m);
    await svc.applyEvent(activeEvent({ status: 'refunded', eventId: 'evt-r' }));
    expect(m.ledger.flagAbuse).toHaveBeenCalledWith('user@example.com');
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
    // …so the refund stands: revoked + abuse flagged.
    const patch = m.subs.upsert.mock.calls[0][1];
    expect(patch.aiEntitled).toBe(false);
    expect(patch.rc.status).toBe('refunded');
    expect(m.ledger.flagAbuse).toHaveBeenCalledWith('user@example.com');
  });

  it('keeps a disputed source revoked on a routine active webhook (no resurrection)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      rc: { status: 'disputed', subId: 'sub-1' },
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
      rc: { status: 'disputed', subId: 'sub-1' },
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
      rc: { status: 'refunded', subId: 'sub-old' },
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

  it('does NOT reconcile a re-subscription against the stored (old) subId', async () => {
    const m = makeMocks();
    // Prior dodo source is the OLD, now-expired sub.
    m.subs.get.mockResolvedValue({
      dodo: { status: 'expired', subId: 'sub-old' },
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
    expect(patch.dodo.subId).toBe('sub-new');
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
    expect(patch.comp).toBeDefined();
    expect(patch.aiEntitled).toBe(true);
    expect(m.codes.incrementRedemption).toHaveBeenCalledWith('c1');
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
    await expect(svc.withinQuota('u1', 'free')).resolves.toBe(true);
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
