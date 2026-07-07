import { Logger } from "@nestjs/common";
import {
  AiUsageRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  type TombstoneRow,
  TrialLedgerRepository,
  UserRepository,
} from "@pendi/data";
import { utcDay } from "./billing.constants";
import type { BillingProviderMap, BillingRef } from "./billing-provider";

/** The default free-trial length in days, mirrored from `DEFAULT_BILLING.trialDays`
 *  in `entitlement.service.ts`. Only used to synthesize a consumed window for a
 *  paying account with no recorded trial incarnation (legacy / immediate-paid). */
const DEFAULT_TRIAL_DAYS = 7;

/**
 * Money-safety on account deletion. Order is load-bearing, most-critical first:
 *   1. write the deletion-surviving tombstone (captures provider ids + doubles
 *      as the anti-resurrection deny-list) BEFORE anything fallible,
 *   2. attempt to cancel what WE control (Dodo) + delete the RC subscriber,
 *   3. mark the (email-keyed) trial ledger — only for users who actually had a
 *      paying source — so re-signup can't mint a fresh trial.
 * Each step self-guards; the method NEVER throws — deletion must always proceed,
 * and anything unfinished is drained by the retry cron using the ids the
 * tombstone captured (the user row is gone by then, so `userId → customerId` can
 * no longer be resolved live).
 */
export class BillingDeletionService {
  private readonly log = new Logger(BillingDeletionService.name);

  constructor(
    private readonly subs: SubscriptionRepository,
    private readonly tombstones: BillingTombstoneRepository,
    private readonly ledger: TrialLedgerRepository,
    private readonly usage: AiUsageRepository,
    private readonly users: UserRepository,
    private readonly providers: BillingProviderMap,
  ) {}

  /**
   * Called from the Better Auth delete hook, BEFORE `PurgeService` erases data.
   * Order is load-bearing and each step self-guards so NOTHING can throw out of
   * here (deletion must always proceed): capture the record, write the durable
   * tombstone (the retry cron's ONLY handle once the user row — and the
   * `userId → customerId` mapping — is purged), cancel what we control, and only
   * THEN touch the trial ledger. A failure in a later step can never strand the
   * earlier, more-critical ones.
   */
  async onBeforeDelete(userId: string): Promise<void> {
    // Tolerate a transient read failure — we must still write a tombstone so the
    // retry cron has something to drain, even if we couldn't read the ids.
    const rec = await this.subs.get(userId).catch((e) => {
      this.log.error(
        `Billing deletion: subs.get failed for ${userId}: ${String(e)}`,
      );
      return null;
    });
    const email = await this.users.emailById(userId).catch(() => null);
    const hadDodo = !!rec?.dodo;
    const hadRc = !!rec?.rc;

    // (1) The deletion-surviving tombstone FIRST — captures the provider ids the
    // retry cron needs, and doubles as the anti-resurrection deny-list. It is the
    // most important write here, so nothing fallible precedes it.
    try {
      await this.tombstones.write(userId, {
        status: "pending",
        provider: hadDodo ? "dodo" : hadRc ? "rc" : undefined,
        customerId: rec?.dodo?.customerId,
        subId: rec?.dodo?.subId ?? rec?.rc?.subId,
        hadDodo,
        hadRc,
        attempts: 0,
      });
    } catch (e) {
      this.log.error(
        `Billing deletion: tombstone write failed for ${userId}: ${String(e)} — a live sub may be stranded.`,
      );
    }

    // (2) Cancel what we control now (idempotent with the retry cron). Its own
    // try/catch records failed → the cron retries; the .catch is belt-and-braces.
    await this.runCancel(
      {
        userId,
        customerId: rec?.dodo?.customerId,
        subId: rec?.dodo?.subId ?? rec?.rc?.subId,
      },
      { dodo: hadDodo, rc: hadRc },
    ).catch((e) =>
      this.log.error(
        `Billing deletion: runCancel failed for ${userId}: ${String(e)}`,
      ),
    );

    // (3) Trial ledger, LAST and separately guarded so a ledger blip can never
    // prevent the tombstone/cancel above. Only touched when the user ACTUALLY had
    // a paying source/trial — a never-subscribed account that deletes and later
    // returns keeps its first free trial. This is the ONE chance to persist the
    // trial's final token floor before PurgeService erases `ai_usage`, and to
    // stamp the open incarnation's `trialEnd` so its counted time stops here.
    // Carry the abuse flag onto the tombstone when we can read it.
    if (email && (hadDodo || hadRc)) {
      try {
        const abuse = await this.ledger.hasAbuse(email);
        const led = await this.ledger.read(email);
        const mine = (led?.incarnations ?? []).filter(
          (i) => i.userId === userId,
        );
        const open = mine.find((i) => i.trialEnd == null);
        const closedAt = new Date().toISOString();
        if (open) {
          // Deleted mid-trial: floor the cumulative token counter with this
          // incarnation's real spend (day-granular) BEFORE ai_usage is purged,
          // then bound the window. `reconcileTokens` is a MAX, so it never
          // double-counts tokens live metering already added.
          const finalTokens = await this.usage
            .usageSince(userId, utcDay(Date.parse(open.trialStart)))
            .catch(() => 0);
          await this.ledger.reconcileTokens(email, finalTokens);
          await this.ledger.closeIncarnation({
            identity: email,
            userId,
            trialEnd: closedAt,
          });
        } else if (mine.length === 0) {
          // Had a paying source but NO recorded trial incarnation (a legacy row,
          // or an immediate-paid signup): synthesize a fully-used trial window so
          // re-signup still can't mint a fresh trial (preserves one-per-identity).
          const trialEndsAt = rec?.dodo?.trialEndsAt;
          const end = trialEndsAt ?? closedAt;
          const start = new Date(
            Date.parse(end) - DEFAULT_TRIAL_DAYS * 86_400_000,
          ).toISOString();
          await this.ledger.appendIncarnation({
            identity: email,
            userId,
            customerId: rec?.dodo?.customerId,
            trialStart: start,
          });
          await this.ledger.closeIncarnation({
            identity: email,
            userId,
            trialEnd: end,
          });
        }
        // else: this user has only CLOSED incarnations (trial already converted /
        // ended) — already recorded, so nothing more to do.
        if (abuse)
          await this.tombstones
            .write(userId, { abuseFlag: true })
            .catch(() => undefined);
      } catch (e) {
        this.log.error(
          `Billing deletion: trial-ledger step failed for ${userId}: ${String(e)}`,
        );
      }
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
        await this.providers.dodo.cancel?.(ref, "immediate");
        await this.providers.dodo.deleteCustomer?.(ref);
      }
      // Store sub (RC): we cannot cancel it server-side (only the store can),
      // but we delete the RC subscriber to stop any re-grant + satisfy GDPR.
      if (which.rc && this.providers.rc) {
        await this.providers.rc.deleteCustomer?.(ref);
      }
      await this.tombstones.write(ref.userId, {
        status: which.dodo
          ? "cancelled"
          : which.rc
            ? "rc_deleted"
            : "cancelled",
      });
    } catch (e) {
      this.log.warn(
        `Cancel attempt failed for ${ref.userId}: ${String(e)} — tombstone kept for retry.`,
      );
      await this.tombstones.write(ref.userId, {
        status: "failed",
        lastError: String(e),
      });
    }
  }
}
