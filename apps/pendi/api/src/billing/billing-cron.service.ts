import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  BillingTombstoneRepository,
  SubscriptionRepository,
} from '@pendi/data';
import { BillingDeletionService, EntitlementService } from '@pendi/billing';

/** After this many failed cancel attempts, stop auto-retrying and leave the
 *  tombstone for manual inspection (it never re-grants entitlement regardless). */
const MAX_CANCEL_ATTEMPTS = 12;

/** How far back the lapsed-paid self-heal scans. Anything older has been
 *  treated as inactive by the read path for days already; a bounded window
 *  keeps the hourly scan from trawling the full historical backlog. */
const SELF_HEAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Reconcile the two states that have NO provider webhook to announce them:
 *  - comp sources past `expiresAt` (access codes just lapse — no callback), and
 *  - grace/dunning windows past `graceUntil` (a provider MAY send EXPIRATION,
 *    but we don't rely on it — access must not linger if the webhook is lost).
 * Everything else flows through `applyEvent`. Hourly is plenty (the read-path
 * recompute already treats a lapsed source as inactive immediately).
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
      // `expireGraceSource` reconciles-via-GET first, so a recovered payer whose
      // recovery webhook was lost is NOT falsely cut when the window lapses.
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
   * Self-heal for LOST provider webhooks: a paid source whose stored
   * `expiresAt` lapsed while its status still reads live (active / trialing /
   * canceled / rc paused) means either the renewal webhook was missed (the
   * payer is still paying — refresh them) or the terminal webhook was missed
   * (the sub really ended — close it). `expireGraceSource` already does
   * exactly that arbitration: reconcile-via-GET under the per-user apply lock,
   * write a genuinely-live remote state, otherwise expire. The read path
   * treats a lapsed source as inactive immediately, so this only heals the
   * STORED record (and un-revokes a still-paying customer) — hourly is plenty.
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
   * Drain cancellations that failed during account deletion (provider outage,
   * etc.). Works off the deletion-surviving tombstone's captured ids — the user
   * row is long gone. Bounded retries so a permanently-broken id doesn't spin
   * forever; the tombstone still denies any re-grant either way.
   */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async drainCancelTombstones(): Promise<void> {
    for (const t of await this.tombstones.pending()) {
      if ((t.attempts ?? 0) >= MAX_CANCEL_ATTEMPTS) {
        // Retries exhausted. Don't silently drop it — a deleted user can no
        // longer be looked up by email, so a permanently-failing cancel would
        // over-charge them invisibly. Mark 'abandoned' (drops it out of the
        // pending queue and surfaces distinctly in the admin billing-internals
        // tombstone list) and log LOUDLY so an operator cancels it by hand in the
        // provider dashboard. Only escalate once.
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
