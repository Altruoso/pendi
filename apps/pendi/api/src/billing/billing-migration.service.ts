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

const BACKFILL_DELAY_MS = 8_000;
const BACKFILL_BATCH = 100;
/** Both markers expire so a lost one just re-runs an idempotent pass. */
const BACKFILL_DONE_KEY = 'billing:backfill:done';
const BACKFILL_DONE_TTL_SEC = 30 * 86_400;
const REKEY_DONE_KEY = 'billing:trial-rekey:done';
const REKEY_DONE_TTL_SEC = 90 * 86_400;
const REKEY_LOCK_KEY = 'billing:trial-rekey:lock';
const REKEY_LOCK_TTL_SEC = 300;

/**
 * Grandfathers every existing account onto Free.
 *
 * Correctness does NOT depend on it: `EntitlementService.isAiEntitled` is
 * fail-closed, so no `subscription` record already reads as Free and the paywall
 * is right for the whole base the moment it ships. What the seeded record buys
 * is an explicit `tier=free` in the admin support view. Idempotent, so a re-run
 * is a two-SELECT no-op once the base is seeded.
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
    // With payments unconfigured everyone is entitled regardless of any record,
    // so a seeded Free row would be a lie.
    if (!this.ent.billingActive) return;
    // DETACHED from the boot path, which is awaited before the HTTP server
    // accepts traffic: a large base's scan would delay the port opening and
    // trip the health check on first deploy.
    setTimeout(() => {
      // The rekey goes FIRST: it must land before the canonical webhook path
      // can orphan a legacy alias row and hand out a second trial.
      void this.rekeyTrialLedger();
      void this.backfill();
    }, BACKFILL_DELAY_MS);
  }

  /** Money-critical: a trial ledger row left at a legacy key is a second free
   *  trial for the same person. Idempotent and marker-gated. */
  private async rekeyTrialLedger(): Promise<void> {
    try {
      if (await this.cache.get(REKEY_DONE_KEY)) return;
      // The per-group merge is transactional; this only spares two booting
      // replicas doing the same scan.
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
      // The marker stays unset, so the next boot retries.
      this.log.warn(`Trial-ledger rekey skipped (will retry): ${String(e)}`);
    }
  }

  private async backfill(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      if (await this.cache.get(BACKFILL_DONE_KEY)) return;
      const [userIds, subscribed] = await Promise.all([
        this.users.allIds(),
        this.subs.subscribedUserIds(),
      ]);
      const have = new Set(subscribed);
      const missing = userIds.filter((id) => !have.has(id));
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
      await this.cache
        .set(BACKFILL_DONE_KEY, '1', BACKFILL_DONE_TTL_SEC)
        .catch(() => undefined);
    } catch (e) {
      this.log.warn(`Billing backfill skipped: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }
}
