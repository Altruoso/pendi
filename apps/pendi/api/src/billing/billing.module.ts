import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BILLING_PROVIDERS } from './billing.constants';
import type { BillingProviderMap } from './billing-provider';
import { BillingController } from './billing.controller';
import { BillingCronService } from './billing-cron.service';
import { BillingDeletionService } from './billing-deletion.service';
import { BillingManagementService } from './billing-management.service';
import { BillingMigrationService } from './billing-migration.service';
import { BillingPublicController } from './billing-public.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { EntitlementService } from './entitlement.service';
import { SubscriptionRemindersService } from './subscription-reminders.service';
import { AiEntitledGuard } from './guards/ai-entitled.guard';
import { AiRateLimitGuard } from './guards/rate-limit.guard';
import { CompCodeProvider } from './providers/comp-code.provider';
import { DodoBillingProvider } from './providers/dodo.provider';
import { RevenueCatBillingProvider } from './providers/revenuecat.provider';

/**
 * The provider-agnostic entitlement core (#97). Global so the AI-gate guards +
 * `EntitlementService` are injectable from any feature module. Providers are
 * assembled into the `BILLING_PROVIDERS` registry the same way `MAIL_SENDER`
 * is selected — a future `StripeBillingProvider` (or the Dodo one in #98) drops
 * into the registry with no change to gating/metering/admin/money-safety.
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
    EntitlementService,
    BillingCronService,
    BillingDeletionService,
    BillingManagementService,
    BillingMigrationService,
    SubscriptionRemindersService,
    CompCodeProvider,
    RevenueCatBillingProvider,
    DodoBillingProvider,
    AiEntitledGuard,
    AiRateLimitGuard,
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
