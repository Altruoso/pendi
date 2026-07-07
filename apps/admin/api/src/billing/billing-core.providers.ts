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
 * Wire the shared `@pendi/billing` entitlement core IN-PROCESS for the admin API,
 * so admin subscription actions (disable / cancel / refund / block / resync) run
 * the SAME hardened `EntitlementService` the product API uses — never a second,
 * divergent writer, never an HTTP hop. The five core providers come straight from
 * the shared `billingCoreProviders` factory (one source of the 12-token inject
 * list); this app only binds the two seams it differs on: the cache (the package's
 * self-contained Valkey default, busting the SAME `entitlement:<userId>` key on
 * the one shared Valkey) and realtime (the RabbitMQ event bus, which the product
 * API consumes to reach a user's SSE). Dodo cancel/refund need the `DODO_*` env
 * in this service too.
 */
export const billingCoreProviders: Provider[] = coreProviders({
  cache: {
    provide: BILLING_CACHE,
    inject: [ConfigService],
    useFactory: (config: ConfigService): BillingCache =>
      new ValkeyBillingCache(valkeyUrl(config)),
  },
  // No broker → EventsPublisher no-ops (the admin process holds no SSE of its own).
  realtime: { provide: BILLING_REALTIME, useExisting: EventsPublisher },
});
