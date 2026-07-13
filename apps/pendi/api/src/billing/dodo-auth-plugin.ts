import {
  checkout,
  dodopayments,
  portal,
  webhooks,
} from '@dodopayments/better-auth';
import type { BetterAuthPlugin } from 'better-auth';
import { Logger } from '@nestjs/common';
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
 * Every lifecycle handler routes to the SAME `apply` — the provider's
 * `buildEvent` reads the webhook TYPE (and the payload's `payload_type`
 * discriminant) to derive status / timeline / reversal itself, so there is no
 * per-handler status guessing to keep in sync with the provider. `onRefundFailed`
 * is the one exception (it reconciles + alerts rather than writing an event).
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

  const apply = async (payload: unknown): Promise<void> => {
    try {
      const evt = await dodo.buildEvent(
        payload as Parameters<typeof dodo.buildEvent>[0],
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
        // Every lifecycle event routes to the SAME applier — the provider maps
        // the webhook TYPE (via DODO_EVENT) to status / timeline / reversal, so
        // there is no per-handler hint to drift from the provider. First-charge
        // payment declines and unmapped/informational types are ignored inside
        // buildEvent; the dispute-won/withdrawn reversal is encoded in the map.
        onSubscriptionActive: apply,
        onSubscriptionRenewed: apply,
        onSubscriptionPlanChanged: apply,
        onSubscriptionUpdated: apply,
        onSubscriptionOnHold: apply,
        onDunningStarted: apply,
        onDunningRecovered: apply,
        onSubscriptionCancellationScheduled: apply,
        onSubscriptionCancelled: apply,
        onSubscriptionExpired: apply,
        onSubscriptionFailed: apply,
        onPaymentSucceeded: apply,
        onPaymentFailed: apply,
        onRefundSucceeded: apply,
        onRefundFailed,
        onDisputeOpened: apply,
        onDisputeWon: apply,
        onDisputeCancelled: apply,
        onDisputeLost: apply,
        onDisputeAccepted: apply,
        onDisputeExpired: apply,
      }),
    ],
  }) as unknown as BetterAuthPlugin;
}
