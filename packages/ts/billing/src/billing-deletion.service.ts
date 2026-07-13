import { Logger } from "@nestjs/common";
import {
  BillingTombstoneRepository,
  SubscriptionRepository,
  type TombstoneRow,
  TrialLedgerRepository,
  UserRepository,
} from "@pendi/data";
import {
  type BillingProviderKind,
  isSourceActive,
  PAID_PROVIDERS,
} from "@pendi/types";
import type { BillingProviderMap, BillingRef } from "./billing-provider";

/** What the caller should do AFTER the purge completes. `storeSubFarewell` is
 *  present when the deleted account still had a LIVE store subscription we
 *  cannot cancel: send the "your account is deleted — your store subscription
 *  is NOT" email, or the user keeps paying invisibly. Captured here because
 *  once the purge runs, the email and the rc source are gone. */
export interface DeletionFollowUp {
  storeSubFarewell?: { email: string; store?: string };
}

/** The default free-trial length in days, mirrored from `DEFAULT_BILLING.trialDays`
 *  in `entitlement.service.ts`. Only used to synthesize a SPENT trial window for
 *  a paying account with no recorded window (legacy / immediate-paid). */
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
   *
   * Returns the {@link DeletionFollowUp} the caller acts on AFTER the purge
   * (still never throws — a follow-up is advice, not a gate on deletion).
   */
  async onBeforeDelete(userId: string): Promise<DeletionFollowUp> {
    // Tolerate a transient read failure — we must still write a tombstone so the
    // retry cron has something to drain, even if we couldn't read the ids.
    const rec = await this.subs.get(userId).catch((e) => {
      this.log.error(
        `Billing deletion: subs.get failed for ${userId}: ${String(e)}`,
      );
      return null;
    });
    const email = await this.users.emailById(userId).catch(() => null);
    const hadSources = PAID_PROVIDERS.filter((p) => !!rec?.sources?.[p]);
    const hadDodo = hadSources.includes("dodo");
    const hadRc = hadSources.includes("rc");

    // (1) The deletion-surviving tombstone FIRST — captures the provider ids the
    // retry cron needs, and doubles as the anti-resurrection deny-list. It is the
    // most important write here, so nothing fallible precedes it.
    try {
      await this.tombstones.write(userId, {
        status: "pending",
        provider: hadDodo ? "dodo" : hadRc ? "rc" : undefined,
        customerId: rec?.sources?.dodo?.customerId,
        subId: rec?.sources?.dodo?.subId ?? rec?.sources?.rc?.subId,
        hadSources,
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
        customerId: rec?.sources?.dodo?.customerId,
        subId: rec?.sources?.dodo?.subId ?? rec?.sources?.rc?.subId,
      },
      hadSources,
    ).catch((e) =>
      this.log.error(
        `Billing deletion: runCancel failed for ${userId}: ${String(e)}`,
      ),
    );

    // (3) Trial ledger, LAST and separately guarded so a ledger blip can never
    // prevent the tombstone/cancel above. Only touched when the user ACTUALLY had
    // a paying source — a never-subscribed account that deletes and later returns
    // keeps its first free trial. One-window model: `markTrialStarted` is
    // SET-ONCE, so a mid-trial deleter (window already stamped at activation) is
    // untouched and stays recoverable within their window; only a paying account
    // with NO recorded window (legacy / immediate-paid) gets a CONSERVATIVE
    // synthesized stamp — anchored so the window ends at the recorded trial end
    // (or now), i.e. already spent — so re-signup can't mint a fresh trial.
    // Carry the abuse flag onto the tombstone when we can read it.
    if (email && (hadDodo || hadRc)) {
      try {
        const abuse = await this.ledger.hasAbuse(email);
        const end = rec?.sources?.dodo?.trialEndsAt ?? new Date().toISOString();
        const startedAt = new Date(
          Date.parse(end) - DEFAULT_TRIAL_DAYS * 86_400_000,
        ).toISOString();
        await this.ledger.markTrialStarted({
          identity: email,
          userId,
          customerId: rec?.sources?.dodo?.customerId,
          startedAt,
        });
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

    // Farewell follow-up: a LIVE store sub outlives the account — we can only
    // delete the RC subscriber (stops OUR re-grant), the STORE keeps charging
    // until the user cancels there. Hand the caller what it needs to warn them
    // by email AFTER the purge (both the email and the source are erased then).
    if (
      email &&
      rec?.sources?.rc &&
      isSourceActive(rec.sources?.rc, Date.now())
    ) {
      return { storeSubFarewell: { email, store: rec.sources?.rc.store } };
    }
    return {};
  }

  /** Retry-cron entry: re-attempt a pending/failed tombstone via its captured ids. */
  async retry(t: TombstoneRow): Promise<void> {
    await this.tombstones.write(t.userId, { attempts: (t.attempts ?? 0) + 1 });
    await this.runCancel(
      { userId: t.userId, customerId: t.customerId, subId: t.subId },
      t.hadSources ?? [],
    );
  }

  private async runCancel(
    ref: BillingRef,
    which: BillingProviderKind[],
  ): Promise<void> {
    try {
      // Dodo — we control billing: cancel immediately + delete the customer so
      // there is never a future charge.
      if (which.includes("dodo") && this.providers.dodo) {
        await this.providers.dodo.cancel?.(ref, "immediate");
        await this.providers.dodo.deleteCustomer?.(ref);
      }
      // Store sub (RC): we cannot cancel it server-side (only the store can),
      // but we delete the RC subscriber to stop any re-grant + satisfy GDPR.
      if (which.includes("rc") && this.providers.rc) {
        await this.providers.rc.deleteCustomer?.(ref);
      }
      await this.tombstones.write(ref.userId, {
        status: which.includes("dodo")
          ? "cancelled"
          : which.includes("rc")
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
