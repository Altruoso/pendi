import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  BillingTombstoneRepository,
  SubscriptionRepository,
  type TombstoneRow,
  TrialLedgerRepository,
  UserRepository,
} from '@pendi/data';
import { BILLING_PROVIDERS } from './billing.constants';
import type { BillingProviderMap, BillingRef } from './billing-provider';

/**
 * Money-safety on account deletion. Order is load-bearing:
 *   1. capture provider ids + carry the abuse flag into the deletion-surviving
 *      tombstone/ledger BEFORE the user row is erased,
 *   2. mark the (email-keyed) trial ledger so re-signup can't mint a fresh trial,
 *   3. attempt to cancel what WE control (Dodo) + delete the RC subscriber.
 * It NEVER throws — deletion must always proceed; anything unfinished is drained
 * by the retry cron using the ids the tombstone captured (the user row is gone
 * by then, so `userId → customerId` can no longer be resolved live).
 */
@Injectable()
export class BillingDeletionService {
  private readonly log = new Logger(BillingDeletionService.name);

  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly tombstones: BillingTombstoneRepository,
    private readonly ledger: TrialLedgerRepository,
    private readonly users: UserRepository,
    @Inject(BILLING_PROVIDERS)
    private readonly providers: BillingProviderMap,
  ) {}

  /** Called from the Better Auth delete hook, BEFORE `PurgeService` erases data. */
  async onBeforeDelete(userId: string): Promise<void> {
    try {
      const rec = await this.subs.get(userId);
      const email = await this.users.emailById(userId).catch(() => null);
      const abuse = email ? await this.ledger.hasAbuse(email) : false;
      if (email) {
        await this.ledger.markConsumed({
          identity: email,
          userId,
          customerId: rec?.dodo?.customerId,
        });
      }
      const hadDodo = !!rec?.dodo;
      const hadRc = !!rec?.rc;
      await this.tombstones.write(userId, {
        status: 'pending',
        provider: hadDodo ? 'dodo' : hadRc ? 'rc' : undefined,
        customerId: rec?.dodo?.customerId,
        subId: rec?.dodo?.subId ?? rec?.rc?.subId,
        abuseFlag: abuse || undefined,
        hadDodo,
        hadRc,
        attempts: 0,
      });
      await this.runCancel(
        {
          userId,
          customerId: rec?.dodo?.customerId,
          subId: rec?.dodo?.subId ?? rec?.rc?.subId,
        },
        { dodo: hadDodo, rc: hadRc },
      );
    } catch (e) {
      // Never block deletion — leave the tombstone pending for the retry cron.
      this.log.error(
        `Billing deletion prep failed for ${userId}: ${String(e)} — left pending.`,
      );
    }
  }

  /** Retry-cron entry: re-attempt a pending/failed tombstone via its captured ids. */
  async retry(t: TombstoneRow): Promise<void> {
    await this.tombstones.write(t.userId, { attempts: (t.attempts ?? 0) + 1 });
    await this.runCancel(
      { userId: t.userId, customerId: t.customerId, subId: t.subId },
      { dodo: !!t.hadDodo, rc: !!t.hadRc },
    );
  }

  private async runCancel(
    ref: BillingRef,
    which: { dodo: boolean; rc: boolean },
  ): Promise<void> {
    try {
      // Dodo — we control billing: cancel immediately + delete the customer so
      // there is never a future charge.
      if (which.dodo && this.providers.dodo) {
        await this.providers.dodo.cancel?.(ref, 'immediate');
        await this.providers.dodo.deleteCustomer?.(ref);
      }
      // Store sub (RC): we cannot cancel it server-side (only the store can),
      // but we delete the RC subscriber to stop any re-grant + satisfy GDPR.
      if (which.rc && this.providers.rc) {
        await this.providers.rc.deleteCustomer?.(ref);
      }
      await this.tombstones.write(ref.userId, {
        status: which.dodo
          ? 'cancelled'
          : which.rc
            ? 'rc_deleted'
            : 'cancelled',
      });
    } catch (e) {
      await this.tombstones.write(ref.userId, {
        status: 'failed',
        lastError: String(e),
      });
    }
  }
}
