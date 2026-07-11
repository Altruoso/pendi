import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from '@pendi/data';
import {
  BILLING_CACHE,
  BILLING_PROVIDERS,
  BILLING_REALTIME,
  billingCoreProviders,
  BillingDeletionService,
  type BillingProviderMap,
  type BillingRealtime,
  DodoBillingProvider,
  EntitlementService,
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
    // ── Shared @pendi/billing core (one source for the 12-token inject list) ──
    // Only the two app-local seams are bound here: cache = this app's real
    // CacheService; realtime = the RabbitMQ event bus (EventsPublisher) whose
    // `emitToUser` rides the bus back to the user's SSE (cross-process +
    // replica-safe) and whose `emitToAdmins` fans a change out to the admin
    // dashboard — falling back to the local RealtimeService when no broker is
    // configured (in-process billing changes still reach the user's SSE).
    ...billingCoreProviders({
      cache: { provide: BILLING_CACHE, useExisting: CacheService },
      realtime: {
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
    }),
    // App-local (not registered by the admin API): the deletion writer that must
    // cancel providers + capture ids into the deletion-surviving tombstone/ledger.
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
  ],
  exports: [
    EntitlementService,
    BillingDeletionService,
    DodoBillingProvider,
    AiEntitledGuard,
    AiRateLimitGuard,
    // The realtime seam, exported so AuthModule's Dodo webhook plugin can emit
    // operator billing.alert cues through the SAME binding (bus with local
    // fallback) instead of re-deriving it.
    BILLING_REALTIME,
  ],
})
export class BillingModule {}
