import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Logger,
  type OnApplicationBootstrap,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BILLING_REALTIME,
  type BillingRealtime,
  EntitlementService,
  RevenueCatBillingProvider,
} from '@pendi/billing';
import { WebhookHealthRepository } from '@pendi/data';

/**
 * PUBLIC provider webhooks (no `AuthGuard`). The Dodo webhook is handled
 * separately by the Better Auth plugin (mounted under `/api/auth/...` so it
 * gets the raw body for HMAC — see #98). This controller owns RevenueCat.
 *
 * A failure inside `applyEvents` (e.g. a transient reconcile) propagates as a
 * 5xx so RevenueCat RETRIES — never swallow (that would drop the event).
 */
@Controller('billing')
export class BillingWebhookController implements OnApplicationBootstrap {
  private readonly log = new Logger(BillingWebhookController.name);

  constructor(
    private readonly ent: EntitlementService,
    private readonly rc: RevenueCatBillingProvider,
    private readonly config: ConfigService,
    @Inject(BILLING_REALTIME) private readonly realtime: BillingRealtime,
    private readonly health: WebhookHealthRepository,
  ) {}

  /** Loud misconfiguration warning, app-local (this controller only exists in
   *  the product API, so the admin API can never false-fire it): RevenueCat
   *  credentials WITHOUT the webhook auth secret means every RC webhook is
   *  rejected 401 — store lifecycle changes then land only via reconcile
   *  pulls, silently degraded. */
  onApplicationBootstrap(): void {
    if (
      this.rc.configured &&
      !this.config.get<string>('REVENUECAT_WEBHOOK_AUTH')
    ) {
      this.log.error(
        'REVENUECAT_WEBHOOK_AUTH is not set while RevenueCat is configured: ' +
          'every RevenueCat webhook will be REJECTED (401), so store renewals/' +
          'cancellations/refunds only land via reconcile. Set it to the same ' +
          'Authorization header value configured in the RC dashboard webhook.',
      );
    }

    // A configured RC with a missing platform PUBLIC key is the silent killer:
    // every store purchase on that platform charges the user, then fails to
    // grant (submitReceipt throws → validate reconciles against a mapping RC
    // never learned), so the buyer stays Expired no matter how often they
    // restore. Make it impossible to miss.
    const missingKeys = this.rc.missingReceiptKeys;
    if (missingKeys.length) {
      this.log.error(
        `RevenueCat is configured but ${missingKeys.join(' and ')} ` +
          `${missingKeys.length > 1 ? 'are' : 'is'} not set: store purchases ` +
          'on the affected platform can NEVER grant entitlement — the buyer is ' +
          'charged, then left Expired. Copy each app’s PUBLIC SDK key from ' +
          'the RC dashboard (API keys → SDK API keys) into the environment.',
      );
    }
  }

  @Post('revenuecat/webhook')
  @HttpCode(200)
  async revenuecat(
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    const secret = this.config.get<string>('REVENUECAT_WEBHOOK_AUTH');
    if (!secret || !safeEqual(auth ?? '', secret)) {
      throw new UnauthorizedException();
    }
    // Heartbeat: an authenticated RC webhook arrived — even an ignored TEST
    // proves the delivery pipe is alive, so stamp BEFORE parse. Best-effort:
    // a heartbeat write must never fail the webhook (RC would then retry).
    const evtMeta = (body as { event?: { type?: string; id?: string } } | null)
      ?.event;
    void this.health
      .stamp('rc', { eventType: evtMeta?.type, eventId: evtMeta?.id })
      .catch((e) =>
        this.log.warn(`RC webhook health stamp failed: ${String(e)}`),
      );
    const events = this.rc.parseWebhook(body);
    await this.ent.applyEvents(events);
    // A TRANSFER silently re-homes a paying store sub between accounts — apply
    // handles the entitlement, but an operator should still see it happened
    // (support tickets about "my subscription vanished" start here). Emit AFTER
    // apply so the dashboard's refetch sees the moved state. Best-effort.
    const type = (body as { event?: { type?: string } } | null)?.event?.type;
    if (type === 'TRANSFER' && events) {
      const list = Array.isArray(events) ? events : [events];
      this.realtime.emitToAdmins?.({
        type: 'billing.alert',
        kind: 'rc_transfer',
        userIds: list.map((e) => e.userId),
        message:
          'RevenueCat transferred a store subscription between accounts.',
      });
    }
    return { ok: true };
  }
}

/** Constant-time string compare (avoids leaking the secret via timing). */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
