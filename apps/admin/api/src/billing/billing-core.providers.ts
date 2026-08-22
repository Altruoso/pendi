import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BILLING_CACHE,
  BILLING_REALTIME,
  type BillingCache,
  billingCoreProviders as coreProviders,
  ValkeyBillingCache,
} from '@pendi/billing';
import { EventsPublisher } from '@pendi/events';

const valkeyUrl = (config: ConfigService): string | null =>
  config.get<string>('VALKEY_URL') || config.get<string>('REDIS_URL') || null;

/**
 * The shared `@pendi/billing` core, wired IN-PROCESS so every admin subscription
 * action runs the same `EntitlementService` the product API does — never a
 * second, divergent writer. Only the two seams this app differs on are bound
 * here: the cache, which must bust the SAME `entitlement:<userId>` key on the
 * one shared Valkey, and realtime, which the product API consumes to reach a
 * user's SSE. Cancel and refund need the provider env in this service too.
 */
export const billingCoreProviders: Provider[] = coreProviders({
  cache: {
    provide: BILLING_CACHE,
    inject: [ConfigService],
    useFactory: (config: ConfigService): BillingCache =>
      new ValkeyBillingCache(valkeyUrl(config)),
  },
  // With no broker the publisher no-ops, and this process holds no SSE anyway.
  realtime: { provide: BILLING_REALTIME, useExisting: EventsPublisher },
});
