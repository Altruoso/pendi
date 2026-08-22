import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  type EntitlementDTO,
  IapValidateRequest,
  RedeemCodeRequest,
} from '@pendi/types';
import { AuthGuard, CurrentUserId } from '../auth/auth.guard';
import {
  BillingManagementService,
  type ManagementAction,
} from './billing-management.service';
import {
  EntitlementService,
  RcReceiptRejectedError,
  RevenueCatBillingProvider,
  verifyIapAccountToken,
} from '@pendi/billing';

/** Entitlement is GLOBAL — one record per user — so every route here reads the
 *  same source of truth whatever platform the client is on (docs/BILLING.md). */
@Controller()
@UseGuards(AuthGuard)
export class BillingController {
  private readonly log = new Logger(BillingController.name);
  constructor(
    private readonly ent: EntitlementService,
    private readonly mgmt: BillingManagementService,
    private readonly rc: RevenueCatBillingProvider,
  ) {}

  /** Refetched on every `subscription.changed` SSE, because the client never
   *  trusts the event payload. */
  @Get('subscription')
  getSubscription(@CurrentUserId() userId: string): Promise<EntitlementDTO> {
    return this.ent.getEntitlement(userId);
  }

  /** The reviewer and tester bypass: an access code grants `comp`. */
  @Post('billing/redeem-code')
  redeem(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<EntitlementDTO> {
    const parsed = RedeemCodeRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.ent.redeemCode(userId, parsed.data.code);
  }

  /** The client has no store SDK, so a fresh purchase carries its receipt. **The
   *  server never trusts that receipt** — the provider's verdict is what
   *  grants. */
  @Post('billing/iap/validate')
  async validate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<EntitlementDTO> {
    const parsed = IapValidateRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { fetchToken, platform, productId } = parsed.data;
    if (fetchToken) {
      // Attribution, and it must stay BEFORE the submit: a receipt stamped with
      // another user's account token 409s rather than being re-attributed to
      // this one.
      await verifyIapAccountToken(fetchToken, userId);
      try {
        await this.rc.submitReceipt(userId, {
          fetchToken,
          platform,
          productId,
        });
      } catch (e) {
        // A rejected receipt is the client's problem. A TRANSIENT failure must
        // not eat the purchase, so it falls through to the reconcile and the
        // next validate or the provider's webhook converges it.
        if (e instanceof RcReceiptRejectedError)
          throw new BadRequestException(
            "The store couldn't confirm that purchase.",
          );
        this.log.warn(`RC receipt submit failed for ${userId}: ${String(e)}`);
      }
    }
    return this.ent.reconcile(userId, 'rc');
  }

  /** The iOS escape hatch for a web-billed subscription (#97 §C); `sent: false`
   *  when there is no portal to link to. */
  @Post('billing/management-link')
  sendManagementLink(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ sent: boolean }> {
    const action = (body as { action?: ManagementAction } | null)?.action;
    return this.mgmt.sendManagementLink(userId, action);
  }

  private readonly logger = new Logger('CheckoutReport');

  /** Observability only: it changes NO entitlement, and returns the `eventId`
   *  the error page shows the user so a failed checkout is greppable rather than
   *  a silent redirect. */
  @Post('billing/checkout-report')
  reportCheckout(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): { eventId: string } {
    const eventId = `chk_${randomUUID().slice(0, 12)}`;
    const b = (body ?? {}) as Record<string, unknown>;
    // Every client-supplied field folded into the single-line entry goes
    // through this, or a crafted value forges extra log lines.
    const oneLine = (s: string, max = 200): string =>
      s.replace(/[\r\n\t]+/g, ' ').slice(0, max);
    const outcome =
      typeof b.outcome === 'string' ? oneLine(b.outcome, 32) : 'unknown';
    const status =
      typeof b.status === 'string' && b.status ? oneLine(b.status, 64) : '-';
    const reason = typeof b.reason === 'string' ? oneLine(b.reason, 500) : '';
    let params = '{}';
    try {
      params = JSON.stringify(b.params ?? {}).slice(0, 2000);
    } catch {
      params = '[unserializable]';
    }
    const line = `checkout ${outcome} eventId=${eventId} userId=${userId} status=${status} reason=${JSON.stringify(reason)} params=${params}`;
    if (outcome === 'failed' || outcome === 'cancelled') {
      this.logger.warn(line);
    } else {
      this.logger.log(line);
    }
    return { eventId };
  }
}
