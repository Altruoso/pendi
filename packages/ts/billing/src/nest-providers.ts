import type { Provider } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  AccessCodeRepository,
  AiUsageRepository,
  BillingConfigRepository,
  BillingEventRepository,
  BillingTimelineRepository,
  BillingTombstoneRepository,
  SubscriptionRepository,
  TrialLedgerRepository,
  UserRepository,
} from "@pendi/data";
import { BILLING_PROVIDERS } from "./billing.constants";
import type { BillingProviderMap } from "./billing-provider";
import {
  BILLING_CACHE,
  BILLING_REALTIME,
  type BillingCache,
  type BillingRealtime,
} from "./ports";
import { EntitlementService } from "./entitlement.service";
import { CompCodeProvider } from "./providers/comp-code.provider";
import { DodoBillingProvider } from "./providers/dodo.provider";
import { RevenueCatBillingProvider } from "./providers/revenuecat.provider";

/**
 * The five shared entitlement-core providers, wired IDENTICALLY for both the
 * product API and the admin API from a SINGLE source — so the 12-token
 * `EntitlementService` inject list (and the provider registry) can never drift
 * apart between the two apps (a transposed positional inject list type-checks but
 * fails at runtime, which is exactly the money-critical footgun this removes).
 *
 * Each app supplies only the two seams that genuinely differ, as ready-made Nest
 * providers: `cache` (binds {@link BILLING_CACHE}) and `realtime` (binds
 * {@link BILLING_REALTIME}). App-specific extras — `BillingDeletionService`,
 * crons, guards — stay in each app's own module.
 */
export function billingCoreProviders(opts: {
  cache: Provider;
  realtime: Provider;
}): Provider[] {
  return [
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
    opts.cache,
    opts.realtime,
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
        BillingTimelineRepository,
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
        timeline: BillingTimelineRepository,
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
          timeline,
        ),
    },
  ];
}
