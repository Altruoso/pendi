import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  BillingTombstoneRepository,
  SubscriptionRepository,
} from '@pendi/data';
import { BillingDeletionService, EntitlementService } from '@pendi/billing';

/** Past this, retrying stops and the tombstone waits for a human — it never
 *  re-grants entitlement either way. */
const MAX_CANCEL_ATTEMPTS = 12;

/** Anything older has read as inactive for days already, so the hourly scan is
 *  bounded rather than trawling the whole backlog. */
const SELF_HEAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The two states with NO provider webhook to announce them: a comp source past
 * `expiresAt` (an access code simply lapses) and a grace window past
 * `graceUntil` (a provider MAY send EXPIRATION, but access must not linger when
 * that is lost). Everything else arrives through `applyEvent`.
 */
@Injectable()
export class BillingCronService {
  private readonly log = new Logger(BillingCronService.name);

  constructor(
    private readonly ent: EntitlementService,
    private readonly subs: SubscriptionRepository,
    private readonly tombstones: BillingTombstoneRepository,
    private readonly deletion: BillingDeletionService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async reconcileExpiries(): Promise<void> {
    const nowIso = new Date().toISOString();

    for (const rec of await this.subs.findExpiredComp(nowIso)) {
      if (rec.id) await this.ent.expireSource(rec.id, 'comp');
    }

    for (const rec of await this.subs.findExpiredGrace(nowIso)) {
      if (!rec.id) continue;
      // `expireGraceSource` reconciles via GET first, so a recovered payer whose
      // recovery webhook was lost is not cut when the window lapses.
      if (
        rec.sources?.dodo?.status === 'grace' &&
        rec.sources?.dodo.graceUntil &&
        rec.sources?.dodo.graceUntil < nowIso
      ) {
        await this.ent.expireGraceSource(rec.id, 'dodo');
      }
      if (
        rec.sources?.rc?.status === 'grace' &&
        rec.sources?.rc.graceUntil &&
        rec.sources?.rc.graceUntil < nowIso
      ) {
        await this.ent.expireGraceSource(rec.id, 'rc');
      }
    }
  }

  /**
   * Self-heal for LOST provider webhooks. A paid source whose `expiresAt` lapsed
   * while its status still reads live means one of two webhooks went missing —
   * the renewal (the payer is still paying) or the terminal one (it really
   * ended) — and `expireGraceSource` is already the arbitration between them.
   * The read path treats a lapsed source as inactive immediately, so all this
   * heals is the STORED record, plus the still-paying customer it un-revokes.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async selfHealLapsedPaid(): Promise<void> {
    const now = new Date();
    const nowIso = now.toISOString();
    const cutoffIso = new Date(
      now.getTime() - SELF_HEAL_WINDOW_MS,
    ).toISOString();
    const live = ['active', 'trialing', 'canceled'];
    for (const rec of await this.subs.findLapsedPaid(nowIso, cutoffIso)) {
      if (!rec.id) continue;
      const lapsed = (s?: { status?: string; expiresAt?: string }): boolean =>
        !!s?.status &&
        !!s.expiresAt &&
        s.expiresAt < nowIso &&
        s.expiresAt > cutoffIso;
      if (
        lapsed(rec.sources?.dodo) &&
        live.includes(rec.sources?.dodo?.status ?? '')
      ) {
        await this.ent.expireGraceSource(rec.id, 'dodo');
      }
      if (
        lapsed(rec.sources?.rc) &&
        [...live, 'paused'].includes(rec.sources?.rc?.status ?? '')
      ) {
        await this.ent.expireGraceSource(rec.id, 'rc');
      }
    }
  }

  /**
   * Cancellations that failed during account deletion, retried off the
   * tombstone's captured ids — the user row is long gone. Bounded, so a
   * permanently broken id does not spin forever.
   */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async drainCancelTombstones(): Promise<void> {
    for (const t of await this.tombstones.pending()) {
      if ((t.attempts ?? 0) >= MAX_CANCEL_ATTEMPTS) {
        // Never dropped silently: a deleted user cannot be looked up by email,
        // so a permanently failing cancel over-charges them invisibly.
        // `abandoned` leaves the pending queue and shows distinctly in admin;
        // the loud log is what gets an operator to cancel it by hand. Once only.
        if (t.status !== 'abandoned') {
          this.log.error(
            `ABANDONED cancel tombstone for ${t.userId} after ${t.attempts} attempts ` +
              `(customer=${t.customerId ?? 'n/a'} sub=${t.subId ?? 'n/a'} ` +
              `lastError=${t.lastError ?? 'n/a'}). Cancel this subscription MANUALLY ` +
              `in the provider dashboard — the customer is otherwise still billed.`,
          );
          await this.tombstones
            .write(t.userId, { status: 'abandoned' })
            .catch(() => undefined);
        }
        continue;
      }
      await this.deletion
        .retry(t)
        .catch((e) =>
          this.log.warn(`Cancel retry failed for ${t.userId}: ${String(e)}`),
        );
    }
  }
}
