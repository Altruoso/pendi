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
 * PUBLIC (no `AuthGuard`). Dodo's webhook is elsewhere — the Better Auth plugin,
 * mounted under `/api/auth/...` where it gets the raw body for HMAC (#98).
 *
 * A failure inside `applyEvents` propagates as a 5xx so RevenueCat RETRIES.
 * Swallowing one drops the event for good.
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

  /** RevenueCat credentials WITHOUT the webhook auth secret means every webhook
   *  is rejected 401, and store lifecycle changes then land only via reconcile
   *  pulls — degraded, and silent about it. */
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

    // A missing platform PUBLIC key charges the buyer and then fails to grant:
    // `submitReceipt` throws, validate reconciles against a mapping RevenueCat
    // never learned, and they stay Expired however often they restore.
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
    // Stamped BEFORE the parse, because even an ignored TEST event proves the
    // delivery pipe is alive. Best-effort: a failed heartbeat write must not
    // fail the webhook, or RevenueCat retries a delivery that worked.
    const evtMeta = (body as { event?: { type?: string; id?: string } } | null)
      ?.event;
    void this.health
      .stamp('rc', { eventType: evtMeta?.type, eventId: evtMeta?.id })
      .catch((e) =>
        this.log.warn(`RC webhook health stamp failed: ${String(e)}`),
      );
    const events = this.rc.parseWebhook(body);
    await this.ent.applyEvents(events);
    // A transfer re-homes a paying subscription between accounts, which is
    // where "my subscription vanished" tickets start. AFTER apply, so the
    // dashboard's refetch sees the moved state.
    const type = (body as { event?: { type?: string } } | null)?.event?.type;
    if (type === 'TRANSFER' && events) {
      const list = Array.isArray(events) ? events : [events];
      this.realtime.emitToAdmins?.({
        type: 'billing.alert',
        kind: 'store_transfer',
        userIds: list.map((e) => e.userId),
        message: 'A store subscription was transferred between accounts.',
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
