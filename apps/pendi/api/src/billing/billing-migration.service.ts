import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from '@pendi/data';
import { EntitlementService } from '@pendi/billing';
import { CacheService } from '../cache/cache.service';

/** Delay before the backfill runs, off the boot path (see below). */
const BACKFILL_DELAY_MS = 8_000;
/** Seed missing users in parallel batches, not one sequential round trip each. */
const BACKFILL_BATCH = 100;
/** Once the base is fully seeded, skip the two scans on later boots. Re-verifies
 *  monthly (a Valkey blip that loses the marker just re-runs a harmless pass). */
const BACKFILL_DONE_KEY = 'billing:backfill:done';
const BACKFILL_DONE_TTL_SEC = 30 * 86_400;
/** The trial-ledger canonicalization rekey (money-critical) is a one-time pass;
 *  its done-marker skips the scan on later boots. A lost marker just re-runs a
 *  harmless idempotent pass (rows already at their canonical key are skipped). */
const REKEY_DONE_KEY = 'billing:trial-rekey:done';
const REKEY_DONE_TTL_SEC = 90 * 86_400;
/** Short-lived single-runner lock so two booting replicas don't both scan/rekey. */
const REKEY_LOCK_KEY = 'billing:trial-rekey:lock';
const REKEY_LOCK_TTL_SEC = 300;

/**
 * Existing-user migration: every current account is grandfathered onto Free.
 *
 * Correctness does NOT depend on this — `EntitlementService.isAiEntitled` is
 * fail-closed (no `subscription` record ⇒ Free ⇒ not entitled), so the paywall
 * is right for the whole existing base the moment it ships. This backfill is a
 * convenience so those users have an explicit `tier=free` record (visible in
 * the admin support view, and eligible for the standard 7-day trial anytime,
 * since their `trial_ledger` is empty). Idempotent: it only seeds accounts that
 * lack a record, so re-running on every boot is a cheap two-SELECT no-op once
 * the base is seeded. BYOK / on-device users are never touched (no account).
 */
@Injectable()
export class BillingMigrationService implements OnApplicationBootstrap {
  private readonly log = new Logger(BillingMigrationService.name);

  private running = false;

  constructor(
    private readonly users: UserRepository,
    private readonly subs: SubscriptionRepository,
    private readonly trial: TrialLedgerRepository,
    private readonly config: ConfigService,
    private readonly ent: EntitlementService,
    private readonly cache: CacheService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.get<string>('BILLING_SKIP_BACKFILL') === 'true') return;
    // Open-access (payments unconfigured): everyone is entitled regardless of any
    // record, so seeding Free records would be misleading. Skip.
    if (!this.ent.billingActive) return;
    // DETACH from the boot path: `onApplicationBootstrap` is awaited before the
    // HTTP server accepts traffic, so a large base's scan + seed loop would delay
    // the port opening (health-check / restart loops on first deploy). Kick it off
    // shortly after boot instead — correctness never depends on it (isAiEntitled is
    // fail-closed for un-seeded users).
    setTimeout(() => {
      // The trial-ledger rekey runs FIRST (and near-immediately): it must land
      // before the new canonical webhook path can orphan a legacy alias row and
      // hand out a second trial. It's a small table, so its scan is cheap.
      void this.rekeyTrialLedger();
      void this.backfill();
    }, BACKFILL_DELAY_MS);
  }

  /** Money-critical one-time rekey of the trial ledger to canonical identities.
   *  Idempotent + marker-gated; a failure is logged and retried next boot. */
  private async rekeyTrialLedger(): Promise<void> {
    try {
      if (await this.cache.get(REKEY_DONE_KEY)) return;
      // Single-runner lock so two booting replicas don't scan/rekey at once (the
      // per-group merge is transactional, but the lock avoids redundant work).
      if (!(await this.cache.setNx(REKEY_LOCK_KEY, '1', REKEY_LOCK_TTL_SEC)))
        return;
      const n = await this.trial.rekeyToCanonical();
      if (n)
        this.log.log(
          `Trial-ledger rekey: canonicalized ${n} legacy row(s) to their stable identity.`,
        );
      await this.cache
        .set(REKEY_DONE_KEY, '1', REKEY_DONE_TTL_SEC)
        .catch(() => undefined);
    } catch (e) {
      // Leave the marker unset so the next boot retries; the pass is idempotent.
      this.log.warn(`Trial-ledger rekey skipped (will retry): ${String(e)}`);
    }
  }

  private async backfill(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Skip the two full-table scans once the base has been seeded.
      if (await this.cache.get(BACKFILL_DONE_KEY)) return;
      const [userIds, subscribed] = await Promise.all([
        this.users.allIds(),
        this.subs.subscribedUserIds(),
      ]);
      const have = new Set(subscribed);
      const missing = userIds.filter((id) => !have.has(id));
      // Seed in parallel batches rather than one sequential UPSERT per user.
      for (let i = 0; i < missing.length; i += BACKFILL_BATCH) {
        await Promise.all(
          missing
            .slice(i, i + BACKFILL_BATCH)
            .map((id) => this.subs.createFree(id).catch(() => undefined)),
        );
      }
      if (missing.length)
        this.log.log(
          `Billing backfill: seeded ${missing.length} existing user(s) to Free.`,
        );
      // Base fully seeded → later boots skip the scans.
      await this.cache
        .set(BACKFILL_DONE_KEY, '1', BACKFILL_DONE_TTL_SEC)
        .catch(() => undefined);
    } catch (e) {
      // Never let a backfill failure matter — the fail-closed read covers un-seeded users.
      this.log.warn(`Billing backfill skipped: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }
}
