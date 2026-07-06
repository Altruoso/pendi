import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingConfigRepository,
  BillingEventRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from '@pendi/data';
import {
  BILLING_CACHE,
  BILLING_PROVIDERS,
  BILLING_REALTIME,
  type BillingCache,
  BillingDeletionService,
  type BillingProviderMap,
  type BillingRealtime,
  CompCodeProvider,
  DodoBillingProvider,
  EntitlementService,
  RevenueCatBillingProvider,
} from '@pendi/billing';
import { EventsPublisher } from '@pendi/events';
import { CacheService } from '../cache/cache.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { BillingController } from './billing.controller';
import { BillingCronService } from './billing-cron.service';
import { BillingManagementService } from './billing-management.service';
import { BillingMigrationService } from './billing-migration.service';
import { BillingPublicController } from './billing-public.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { SubscriptionRemindersService } from './subscription-reminders.service';
import { AiEntitledGuard } from './guards/ai-entitled.guard';
import { AiRateLimitGuard } from './guards/rate-limit.guard';

/**
 * The provider-agnostic entitlement core (#97). Global so the AI-gate guards +
 * `EntitlementService` are injectable from any feature module. The core itself
 * (`EntitlementService`, the provider strategies, `BillingDeletionService`) now
 * lives in the shared `@pendi/billing` package so the admin API runs the SAME
 * hardened writer in-process (no HTTP hop). Those classes are framework-agnostic
 * (like the `@pendi/data` repos), so they are wired here via `useFactory`, with
 * the two app-local seams bound as ports: `BILLING_CACHE` → this app's
 * `CacheService`, `BILLING_REALTIME` → a Valkey publisher (replica-safe) that
 * falls back to the local `RealtimeService` when Valkey is absent. The HTTP /
 * schedule / better-auth glue (controllers, crons, guards, management) stays
 * app-local. A future `StripeBillingProvider` still drops into the registry with
 * no change to gating/metering/admin/money-safety.
 */
@Global()
@Module({
  imports: [NotificationsModule],
  controllers: [
    BillingController,
    BillingPublicController,
    BillingWebhookController,
  ],
  providers: [
    // App-local glue (@Injectable, compiled here with decorator metadata).
    BillingCronService,
    BillingManagementService,
    BillingMigrationService,
    SubscriptionRemindersService,
    AiEntitledGuard,
    AiRateLimitGuard,
    // ── Shared @pendi/billing core, wired explicitly (decorator-free classes) ──
    { provide: CompCodeProvider, useFactory: () => new CompCodeProvider() },
    {
      provide: RevenueCatBillingProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new RevenueCatBillingProvider(config),
    },
    {
      provide: DodoBillingProvider,
      inject: [ConfigService, SubscriptionRepository, UserRepository],
      useFactory: (
        config: ConfigService,
        subs: SubscriptionRepository,
        users: UserRepository,
      ) => new DodoBillingProvider(config, subs, users),
    },
    {
      provide: BILLING_PROVIDERS,
      inject: [
        CompCodeProvider,
        RevenueCatBillingProvider,
        DodoBillingProvider,
      ],
      useFactory: (
        comp: CompCodeProvider,
        rc: RevenueCatBillingProvider,
        dodo: DodoBillingProvider,
      ): BillingProviderMap => ({ comp, rc, dodo }),
    },
    // Ports: cache = the app's real CacheService; realtime = the RabbitMQ event
    // bus (EventsPublisher). Its `emitToUser` rides the bus and is delivered back
    // by this app's RealtimeConsumerController → the user's SSE (cross-process +
    // replica-safe), and its `emitToAdmins` fans a billing/code change out to the
    // admin dashboard. With NO broker configured, fall back to the local
    // RealtimeService so in-process billing changes still reach the user's SSE
    // directly (admin live updates simply require the bus).
    { provide: BILLING_CACHE, useExisting: CacheService },
    {
      provide: BILLING_REALTIME,
      inject: [ConfigService, EventsPublisher, RealtimeService],
      useFactory: (
        config: ConfigService,
        events: EventsPublisher,
        realtime: RealtimeService,
      ): BillingRealtime => {
        const url = config.get<string>('RABBITMQ_URL')?.trim();
        return url ? events : realtime;
      },
    },
    {
      provide: BillingDeletionService,
      inject: [
        SubscriptionRepository,
        BillingTombstoneRepository,
        TrialLedgerRepository,
        UserRepository,
        BILLING_PROVIDERS,
      ],
      useFactory: (
        subs: SubscriptionRepository,
        tombstones: BillingTombstoneRepository,
        ledger: TrialLedgerRepository,
        users: UserRepository,
        providers: BillingProviderMap,
      ) =>
        new BillingDeletionService(subs, tombstones, ledger, users, providers),
    },
    {
      provide: EntitlementService,
      inject: [
        SubscriptionRepository,
        BillingEventRepository,
        BillingTombstoneRepository,
        TrialLedgerRepository,
        AiUsageRepository,
        AccessCodeRepository,
        BillingConfigRepository,
        UserRepository,
        BILLING_CACHE,
        BILLING_REALTIME,
        ConfigService,
        BILLING_PROVIDERS,
      ],
      useFactory: (
        subs: SubscriptionRepository,
        events: BillingEventRepository,
        tombstones: BillingTombstoneRepository,
        ledger: TrialLedgerRepository,
        usage: AiUsageRepository,
        codes: AccessCodeRepository,
        billingCfg: BillingConfigRepository,
        users: UserRepository,
        cache: BillingCache,
        realtime: BillingRealtime,
        config: ConfigService,
        providers: BillingProviderMap,
      ) =>
        new EntitlementService(
          subs,
          events,
          tombstones,
          ledger,
          usage,
          codes,
          billingCfg,
          users,
          cache,
          realtime,
          config,
          providers,
        ),
    },
  ],
  exports: [
    EntitlementService,
    BillingDeletionService,
    DodoBillingProvider,
    AiEntitledGuard,
    AiRateLimitGuard,
  ],
})
export class BillingModule {}
