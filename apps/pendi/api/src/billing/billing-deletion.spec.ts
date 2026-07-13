import { BillingDeletionService } from '@pendi/billing';

/**
 * Deletion money-safety: the tombstone/cancel steps are pinned elsewhere; these
 * specs pin the two follow-ups — the conservative one-window trial stamp (a
 * paying deleter can't re-mint a trial) and the store-sub farewell handoff (a
 * live store sub outlives the account, so the caller must warn by email).
 */
function makeMocks() {
  return {
    subs: { get: jest.fn().mockResolvedValue(null) },
    tombstones: { write: jest.fn().mockResolvedValue(undefined) },
    ledger: {
      hasAbuse: jest.fn().mockResolvedValue(false),
      markTrialStarted: jest.fn().mockResolvedValue(undefined),
    },
    users: { emailById: jest.fn().mockResolvedValue('user@example.com') },
    providers: {
      dodo: {
        cancel: jest.fn().mockResolvedValue(undefined),
        deleteCustomer: jest.fn().mockResolvedValue(undefined),
      },
      rc: { deleteCustomer: jest.fn().mockResolvedValue(undefined) },
    },
  };
}

function build(m: ReturnType<typeof makeMocks>) {
  return new BillingDeletionService(
    m.subs as never,
    m.tombstones as never,
    m.ledger as never,
    m.users as never,
    m.providers as never,
  );
}

const FUTURE = '2999-01-01T00:00:00.000Z';

describe('BillingDeletionService.onBeforeDelete', () => {
  it('hands back a storeSubFarewell for a LIVE store sub (the store keeps billing)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: {
        rc: {
          status: 'active',
          subId: 'p1',
          store: 'play_store',
          expiresAt: FUTURE,
        },
      },
    });
    const followUp = await build(m).onBeforeDelete('u1');
    expect(followUp.storeSubFarewell).toEqual({
      email: 'user@example.com',
      store: 'play_store',
    });
  });

  it('returns no farewell for a dodo-only sub (we cancelled it ourselves)', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: { dodo: { status: 'active', subId: 's1', expiresAt: FUTURE } },
    });
    const followUp = await build(m).onBeforeDelete('u1');
    expect(followUp.storeSubFarewell).toBeUndefined();
    expect(m.providers.dodo.cancel).toHaveBeenCalled();
  });

  it('returns no farewell for a DEAD store source', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'free',
      aiEntitled: false,
      sources: { rc: { status: 'expired', subId: 'p1', store: 'app_store' } },
    });
    const followUp = await build(m).onBeforeDelete('u1');
    expect(followUp.storeSubFarewell).toBeUndefined();
  });

  it('stamps a conservative SET-ONCE trial window for a paying deleter', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({
      tier: 'paid',
      aiEntitled: true,
      sources: { dodo: { status: 'active', subId: 's1', customerId: 'cus_1' } },
    });
    await build(m).onBeforeDelete('u1');
    // markTrialStarted is set-once at the repo, so a mid-trial deleter's real
    // stamp survives; a legacy paying account gets an already-spent window.
    expect(m.ledger.markTrialStarted).toHaveBeenCalledWith(
      expect.objectContaining({
        identity: 'user@example.com',
        userId: 'u1',
        customerId: 'cus_1',
      }),
    );
  });

  it('never touches the trial ledger for a never-subscribed account', async () => {
    const m = makeMocks();
    m.subs.get.mockResolvedValue({ tier: 'free', aiEntitled: false });
    await build(m).onBeforeDelete('u1');
    expect(m.ledger.markTrialStarted).not.toHaveBeenCalled();
  });

  it('never throws — a follow-up is advice, not a gate on deletion', async () => {
    const m = makeMocks();
    m.subs.get.mockRejectedValue(new Error('db down'));
    await expect(build(m).onBeforeDelete('u1')).resolves.toEqual({});
    // The tombstone still lands even when the record read failed.
    expect(m.tombstones.write).toHaveBeenCalled();
  });
});
