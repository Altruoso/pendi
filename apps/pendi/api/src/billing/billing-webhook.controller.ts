import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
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

/**
 * PUBLIC provider webhooks (no `AuthGuard`). The Dodo webhook is handled
 * separately by the Better Auth plugin (mounted under `/api/auth/...` so it
 * gets the raw body for HMAC — see #98). This controller owns RevenueCat.
 *
 * A failure inside `applyEvents` (e.g. a transient reconcile) propagates as a
 * 5xx so RevenueCat RETRIES — never swallow (that would drop the event).
 */
@Controller('billing')
export class BillingWebhookController {
  constructor(
    private readonly ent: EntitlementService,
    private readonly rc: RevenueCatBillingProvider,
    private readonly config: ConfigService,
    @Inject(BILLING_REALTIME) private readonly realtime: BillingRealtime,
  ) {}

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
