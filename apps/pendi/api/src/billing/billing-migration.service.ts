import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionRepository, UserRepository } from '@pendi/data';
import { EntitlementService } from './entitlement.service';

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

  constructor(
    private readonly users: UserRepository,
    private readonly subs: SubscriptionRepository,
    private readonly config: ConfigService,
    private readonly ent: EntitlementService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>('BILLING_SKIP_BACKFILL') === 'true') return;
    // Open-access (payments unconfigured): everyone is entitled regardless of any
    // record, so seeding Free records would be misleading. Skip.
    if (!this.ent.billingActive) return;
    try {
      const [userIds, subscribed] = await Promise.all([
        this.users.allIds(),
        this.subs.subscribedUserIds(),
      ]);
      const have = new Set(subscribed);
      const missing = userIds.filter((id) => !have.has(id));
      if (!missing.length) return;
      for (const id of missing) await this.subs.createFree(id);
      this.log.log(
        `Billing backfill: seeded ${missing.length} existing user(s) to Free.`,
      );
    } catch (e) {
      // Never crash boot — the fail-closed read already covers un-seeded users.
      this.log.warn(`Billing backfill skipped: ${String(e)}`);
    }
  }
}
