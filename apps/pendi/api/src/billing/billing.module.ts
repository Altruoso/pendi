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
 * The provider-agnostic entitlement core (#97). Global so the AI-gate guards and
 * `EntitlementService` are injectable from any feature module.
 *
 * The core lives in `@pendi/billing` so the admin API runs the SAME hardened
 * writer in-process rather than over an HTTP hop. Those classes are
 * framework-agnostic, hence the `useFactory` wiring; only the app-local seams
 * are bound here.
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
    BillingCronService,
    BillingManagementService,
    BillingMigrationService,
    SubscriptionRemindersService,
    AiEntitledGuard,
    AiRateLimitGuard,
    // The bus is preferred because its `emitToUser` rides back to the user's SSE
    // across processes and replicas; the local `RealtimeService` reaches only
    // this one, which is all a broker-less deployment has.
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
    // NOT registered by the admin API: the deletion writer has to cancel at the
    // providers and capture ids into the tombstone that survives the deletion.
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
    // Exported so AuthModule's webhook plugin emits operator alerts through the
    // SAME binding rather than re-deriving the bus-or-local choice.
    BILLING_REALTIME,
  ],
})
export class BillingModule {}
