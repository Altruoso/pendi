import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntitlementService } from './entitlement.service';
import { RevenueCatBillingProvider } from './providers/revenuecat.provider';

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
    await this.ent.applyEvents(this.rc.parseWebhook(body));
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
