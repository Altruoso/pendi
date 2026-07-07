import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionRepository, UserRepository } from '@pendi/data';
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
    setTimeout(() => void this.backfill(), BACKFILL_DELAY_MS);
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
