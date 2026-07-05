import {
  checkout,
  dodopayments,
  portal,
  webhooks,
} from '@dodopayments/better-auth';
import type { BetterAuthPlugin } from 'better-auth';
import { Logger } from '@nestjs/common';
import type { SubStatus } from '@pendi/types';
import type { EntitlementService } from './entitlement.service';
import type { DodoBillingProvider } from './providers/dodo.provider';

const log = new Logger('DodoAuthPlugin');

/**
 * Build the `@dodopayments/better-auth` plugin, with every webhook handler
 * routed through `EntitlementService.applyEvent` (the ONE writer). Mounted under
 * `/api/auth/...`, so it receives the raw body for HMAC verification for free.
 * Returns null when Dodo isn't configured, so the app runs (Free-only) without
 * keys — and the checkout/portal endpoints simply don't exist.
 *
 * Each handler passes a `statusHint`; the provider's `buildEvent` refines
 * trial-vs-paid from the payload, so `onSubscriptionActive` correctly becomes
 * `trialing` (card-on-file trial) or `active` (immediate paid).
 */
export function buildDodoAuthPlugin(
  dodo: DodoBillingProvider,
  ent: EntitlementService,
): BetterAuthPlugin | null {
  const client = dodo.client;
  if (!client || !dodo.webhookKey) return null;

  const apply =
    (statusHint: SubStatus, reversal = false) =>
    async (payload: unknown): Promise<void> => {
      try {
        const evt = await dodo.buildEvent(
          payload as Parameters<typeof dodo.buildEvent>[0],
          statusHint,
          reversal,
        );
        await ent.applyEvents(evt);
      } catch (e) {
        // Rethrow so the plugin returns 5xx and Dodo retries (never drop).
        log.warn(`Dodo webhook apply failed: ${String(e)}`);
        throw e;
      }
    };

  return dodopayments({
    // Dual-package hazard: the SDK's `DodoPayments` resolves to distinct (but
    // runtime-identical) CJS/ESM types; cast to the plugin's expected shape.
    client: client as unknown as Parameters<typeof dodopayments>[0]['client'],
    createCustomerOnSignUp: true,
    use: [
      checkout({
        products: dodo.productId
          ? [{ productId: dodo.productId, slug: 'pendi' }]
          : [],
        successUrl: dodo.successUrl,
        authenticatedUsersOnly: true,
      }),
      portal(),
      webhooks({
        webhookKey: dodo.webhookKey,
        onSubscriptionActive: apply('trialing'),
        onSubscriptionRenewed: apply('active'),
        onSubscriptionPlanChanged: apply('active'),
        onSubscriptionUpdated: apply('active'),
        onSubscriptionOnHold: apply('grace'),
        onDunningStarted: apply('grace'),
        onDunningRecovered: apply('active'),
        onSubscriptionCancellationScheduled: apply('canceled'),
        onSubscriptionCancelled: apply('expired'),
        onSubscriptionExpired: apply('expired'),
        onSubscriptionFailed: apply('expired'),
        onPaymentSucceeded: apply('active'),
        onPaymentFailed: apply('grace'),
        onRefundSucceeded: apply('refunded'),
        onDisputeOpened: apply('disputed'),
        // reversal=true → the ONLY signal that lifts a sticky disputed source
        // and clears the abuse flag (a routine renewal→active must not).
        onDisputeWon: apply('active', true),
        onDisputeLost: apply('expired'),
        onDisputeAccepted: apply('expired'),
      }),
    ],
  }) as unknown as BetterAuthPlugin;
}
