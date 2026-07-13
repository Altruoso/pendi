import {
  checkout,
  dodopayments,
  portal,
  webhooks,
} from '@dodopayments/better-auth';
import type { BetterAuthPlugin } from 'better-auth';
import { Logger } from '@nestjs/common';
import type { SubStatus } from '@pendi/types';
import type {
  BillingAlertRepository,
  WebhookHealthRepository,
} from '@pendi/data';
import {
  type BillingRealtime,
  type DodoBillingProvider,
  DodoOrphanedRevocationError,
  type EntitlementService,
} from '@pendi/billing';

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
 *
 * `alerts`/`realtime` are the operator-attention seams: an unresolvable
 * refund/dispute persists a `billing_alert` row (+ live SSE cue) so an admin
 * sees the orphaned revocation while Dodo retries the webhook, and a FAILED
 * refund is alerted so the money is re-issued by hand.
 */
export function buildDodoAuthPlugin(
  dodo: DodoBillingProvider,
  ent: EntitlementService,
  opts: {
    alerts?: BillingAlertRepository;
    realtime?: BillingRealtime;
    health?: WebhookHealthRepository;
  } = {},
): BetterAuthPlugin | null {
  const client = dodo.client;
  if (!client || !dodo.webhookKey) return null;
  const { alerts, realtime, health } = opts;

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
        if (e instanceof DodoOrphanedRevocationError) {
          // Money moved but nobody was revoked. Persist the alert NOW (keyed
          // by eventId, so Dodo's retries upsert one row, not one per retry)
          // and cue the dashboard — then still rethrow so Dodo keeps retrying
          // (a later retry may resolve once the customer mapping lands).
          log.error(e.message);
          await alerts
            ?.record({
              kind: 'orphaned_revocation',
              provider: 'dodo',
              eventId: e.eventId,
              detail: `${e.eventType}: ${e.detail}`,
            })
            .catch((pe) =>
              log.warn(`billing_alert persist failed: ${String(pe)}`),
            );
          realtime?.emitToAdmins?.({
            type: 'billing.alert',
            kind: 'orphaned_revocation',
            message: e.message,
          });
          throw e;
        }
        // Rethrow so the plugin returns non-2xx and Dodo retries (never drop).
        log.warn(`Dodo webhook apply failed: ${String(e)}`);
        throw e;
      }
    };

  /**
   * A FAILED refund is the inverse of the optimistic admin-refund path: the
   * local source was already expired, but the customer did NOT get their money
   * back. Alert loudly (the refund must be re-issued from the Dodo dashboard)
   * and reconcile so the still-billed customer gets their access back — never
   * strand a charged user.
   */
  const onRefundFailed = async (payload: unknown): Promise<void> => {
    const userId = await dodo.resolveWebhookUser(
      payload as Parameters<typeof dodo.resolveWebhookUser>[0],
    );
    log.error(
      `Dodo refund FAILED${userId ? ` for ${userId}` : ''} — the customer did ` +
        `NOT get their money back. Re-issue the refund from the Dodo dashboard.`,
    );
    realtime?.emitToAdmins?.({
      type: 'billing.alert',
      kind: 'refund_failed',
      userId: userId ?? undefined,
      message:
        'A Dodo refund failed — the customer was not repaid. Re-issue it from the Dodo dashboard.',
    });
    if (userId) await ent.reconcile(userId, 'dodo');
  };

  return dodopayments({
    // Dual-package hazard: the SDK's `DodoPayments` resolves to distinct (but
    // runtime-identical) CJS/ESM types; cast to the plugin's expected shape.
    client: client as unknown as Parameters<typeof dodopayments>[0]['client'],
    createCustomerOnSignUp: true,
    use: [
      checkout({
        // Resolve the product id at checkout time (not boot): the admin override
        // in `providerRefs.dodo.productId` wins, else the DODO_PRODUCT_ID env
        // seed — so changing the Dodo product in the admin dash takes effect
        // without a redeploy. Same env-default-then-override model the store
        // product ids use (storeRefs / storeProductIds).
        products: async () => {
          const productId = await ent.resolveDodoProductId();
          return productId ? [{ productId, slug: 'pendi' }] : [];
        },
        successUrl: dodo.successUrl,
        authenticatedUsersOnly: true,
      }),
      portal(),
      webhooks({
        webhookKey: dodo.webhookKey,
        // Heartbeat: the catch-all fires for EVERY delivered event (handled or
        // not), so the admin can see the Dodo webhook pipe is alive. Best-effort
        // and swallowed — a heartbeat write must never 500 the webhook (which
        // would make Dodo needlessly retry a perfectly-good delivery).
        onPayload: async (payload: unknown): Promise<void> => {
          const type = (payload as { type?: string } | null)?.type;
          await health
            ?.stamp('dodo', { eventType: type })
            .catch((e) =>
              log.warn(`Dodo webhook health stamp failed: ${String(e)}`),
            );
        },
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
        // First-charge declines are ignored inside buildEvent (no stored
        // source → subscription.failed owns it); with a source this is dunning.
        onPaymentFailed: apply('grace'),
        onRefundSucceeded: apply('refunded'),
        onRefundFailed,
        onDisputeOpened: apply('disputed'),
        // reversal=true → the ONLY signals that lift a sticky disputed source
        // and clear the abuse flag (a routine renewal→active must not):
        // the merchant WON, or the customer WITHDREW the dispute.
        onDisputeWon: apply('active', true),
        onDisputeCancelled: apply('active', true),
        onDisputeLost: apply('expired'),
        onDisputeAccepted: apply('expired'),
        // The dispute window lapsed without resolution in our favor — the
        // funds stay reversed, so the sub ends.
        onDisputeExpired: apply('expired'),
      }),
    ],
  }) as unknown as BetterAuthPlugin;
}
