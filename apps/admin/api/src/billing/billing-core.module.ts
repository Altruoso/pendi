import { Global, Module } from '@nestjs/common';
import {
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
 * Global, so the billing endpoints AND the user purge share one set of writers.
 * `BillingDeletionService` is the money-safety half: a purge must capture the
 * provider ids into the deletion-surviving tombstone and cancel upstream BEFORE
 * any row is erased, or a purged paying user keeps getting charged.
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
  exports: [EntitlementService, BillingDeletionService],
})
export class BillingCoreModule {}
