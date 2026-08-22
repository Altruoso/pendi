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
 * Build the `@dodopayments/better-auth` plugin, with every webhook handler routed
 * through `EntitlementService.applyEvent` — the ONE writer. Mounted under
 * `/api/auth/...`, so it receives the raw body for HMAC verification for free,
 * and null when Dodo is unconfigured, so the app runs Free-only without keys.
 *
 * Every lifecycle handler routes to the SAME `apply`: the provider's `buildEvent`
 * derives status / timeline / reversal from the webhook type, so no per-handler
 * guess can drift from it. `onRefundFailed` is the one exception, reconciling and
 * alerting rather than writing an event.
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
        // Money moved but nobody was revoked. Keyed by eventId, so Dodo's
        // retries upsert one row rather than one per retry — and still rethrown,
        // because a later retry may resolve once the customer mapping lands.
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
   * The inverse of the optimistic admin-refund path: the local source was
   * already expired, but the customer did NOT get their money back. Alert (it
   * must be re-issued by hand) and reconcile, so a still-billed customer is
   * never stranded without access.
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
        // Resolved at checkout time rather than at boot, so changing the product
        // in the admin dash takes effect without a redeploy.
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
        // Fires for EVERY delivered event, handled or not, so an admin can see
        // the pipe is alive. Swallowed: a heartbeat write must never 500 a
        // perfectly good delivery into a retry.
        onPayload: async (payload: unknown): Promise<void> => {
          const type = (payload as { type?: string } | null)?.type;
          await health
            ?.stamp('dodo', { eventType: type })
            .catch((e) =>
              log.warn(`Dodo webhook health stamp failed: ${String(e)}`),
            );
        },
        // Unmapped and informational types, and first-charge payment declines,
        // are ignored inside `buildEvent`.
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
