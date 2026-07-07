import { Global, Module } from '@nestjs/common';
import {
  AiUsageRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from '@pendi/data';
import {
  BILLING_PROVIDERS,
  BillingDeletionService,
  type BillingProviderMap,
  EntitlementService,
} from '@pendi/billing';
import { billingCoreProviders } from './billing-core.providers';

/**
 * The shared `@pendi/billing` entitlement core, wired once and exported
 * globally so BOTH the billing endpoints AND the user purge use the same
 * hardened writers. `BillingDeletionService` is the money-safety half: an
 * admin purge must capture provider ids into the deletion-surviving
 * tombstone/ledger and cancel Dodo/RC BEFORE any rows are erased — otherwise
 * a purged paying user keeps getting charged.
 */
@Global()
@Module({
  providers: [
    ...billingCoreProviders,
    {
      provide: BillingDeletionService,
      inject: [
        SubscriptionRepository,
        BillingTombstoneRepository,
        TrialLedgerRepository,
        AiUsageRepository,
        UserRepository,
        BILLING_PROVIDERS,
      ],
      useFactory: (
        subs: SubscriptionRepository,
        tombstones: BillingTombstoneRepository,
        ledger: TrialLedgerRepository,
        usage: AiUsageRepository,
        users: UserRepository,
        providers: BillingProviderMap,
      ) =>
        new BillingDeletionService(
          subs,
          tombstones,
          ledger,
          usage,
          users,
          providers,
        ),
    },
  ],
  exports: [EntitlementService, BillingDeletionService],
})
export class BillingCoreModule {}
