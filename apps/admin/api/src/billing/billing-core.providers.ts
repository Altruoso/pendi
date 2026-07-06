import type { Provider } from '@nestjs/common';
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
  type BillingProviderMap,
  type BillingRealtime,
  CompCodeProvider,
  DodoBillingProvider,
  EntitlementService,
  RevenueCatBillingProvider,
  ValkeyBillingCache,
} from '@pendi/billing';
import { EventsPublisher } from '@pendi/events';

const valkeyUrl = (config: ConfigService): string | null =>
  config.get<string>('VALKEY_URL') || config.get<string>('REDIS_URL') || null;

/**
 * Wire the shared `@pendi/billing` entitlement core IN-PROCESS for the admin
 * API, so admin subscription actions (disable / cancel / refund / block) run the
 * SAME hardened `EntitlementService` the product API uses — never a second,
 * divergent writer, never an HTTP hop into the product API. The `@pendi/billing`
 * classes are framework-agnostic (like the `@pendi/data` repos), so they are
 * wired via `useFactory`. The admin API has no `CacheService`/`RealtimeService`,
 * so the two ports bind to the package's self-contained Valkey defaults: the
 * cache busts the SAME `entitlement:<userId>` key on the one shared Valkey, and
 * the realtime publisher pushes `subscription.changed` to the product API's SSE
 * subscriber. Dodo cancel/refund need the `DODO_*` env in this service too.
 */
export const billingCoreProviders: Provider[] = [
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
    inject: [CompCodeProvider, RevenueCatBillingProvider, DodoBillingProvider],
    useFactory: (
      comp: CompCodeProvider,
      rc: RevenueCatBillingProvider,
      dodo: DodoBillingProvider,
    ): BillingProviderMap => ({ comp, rc, dodo }),
  },
  {
    provide: BILLING_CACHE,
    inject: [ConfigService],
    useFactory: (config: ConfigService): BillingCache =>
      new ValkeyBillingCache(valkeyUrl(config)),
  },
  // Realtime = the RabbitMQ event bus. An admin subscription action (disable /
  // cancel / refund / block) pushes `subscription.changed` to the affected
  // user's SSE via the bus (product API consumes it), and `billing.changed` to
  // the admin dashboard. No broker → EventsPublisher no-ops (same as the old
  // no-Valkey behaviour: the admin process holds no SSE sockets of its own).
  { provide: BILLING_REALTIME, useExisting: EventsPublisher },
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
];
