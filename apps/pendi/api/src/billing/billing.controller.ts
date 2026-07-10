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

/**
 * The authenticated entitlement surface. Entitlement is GLOBAL — one record per
 * user — so these read/reconcile the same source of truth regardless of client
 * platform. Management (checkout/portal/cancel) is provider-specific and lives
 * in the provider issues (#98 Dodo; #99/#100 stores).
 */
@Controller()
@UseGuards(AuthGuard)
export class BillingController {
  private readonly log = new Logger(BillingController.name);
  constructor(
    private readonly ent: EntitlementService,
    private readonly mgmt: BillingManagementService,
    private readonly rc: RevenueCatBillingProvider,
  ) {}

  /** The client's authoritative entitlement view. Refetched on every
   *  `subscription.changed` SSE (the client never trusts the event payload). */
  @Get('subscription')
  getSubscription(@CurrentUserId() userId: string): Promise<EntitlementDTO> {
    return this.ent.getEntitlement(userId);
  }

  /** Redeem an access code → free `comp` access (reviewer / tester bypass). */
  @Post('billing/redeem-code')
  redeem(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<EntitlementDTO> {
    const parsed = RedeemCodeRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.ent.redeemCode(userId, parsed.data.code);
  }

  /**
   * Register + reconcile a store purchase (iOS/Android/macOS all validate
   * through RevenueCat). The client has no RC SDK, so a fresh purchase carries
   * its receipt (`fetchToken`) and the server hands it to RC first — then the
   * reconcile pulls the authoritative state back and applies it. The server
   * never trusts the receipt itself; RC's verdict is what grants.
   */
  @Post('billing/iap/validate')
  async validate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<EntitlementDTO> {
    const parsed = IapValidateRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const { fetchToken, platform, productId } = parsed.data;
    if (fetchToken) {
      // Account attribution check, BEFORE the receipt reaches RevenueCat: a
      // StoreKit receipt stamped with another user's appAccountToken 409s
      // (IAP_ACCOUNT_MISMATCH) instead of being re-attributed to this account;
      // tokenless/opaque receipts pass. See verifyIapAccountToken.
      await verifyIapAccountToken(fetchToken, userId);
      try {
        await this.rc.submitReceipt(userId, {
          fetchToken,
          platform,
          productId,
        });
      } catch (e) {
        // A rejected receipt is the CLIENT's problem (spoofed/garbled) → 400.
        // A transient RC failure must NOT eat the purchase: fall through to the
        // reconcile (RC may already know the sub), and the client's next
        // validate / RC's own webhook will converge it.
        if (e instanceof RcReceiptRejectedError)
          throw new BadRequestException('The store receipt was rejected.');
        this.log.warn(`RC receipt submit failed for ${userId}: ${String(e)}`);
      }
    }
    return this.ent.reconcile(userId, 'rc');
  }

  /**
   * Email/push the Dodo portal link (the iOS Dodo-sub escape hatch — see #97
   * §C). Returns `{ sent:false }` for store subs / no Dodo portal.
   */
  @Post('billing/management-link')
  sendManagementLink(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<{ sent: boolean }> {
    const action = (body as { action?: ManagementAction } | null)?.action;
    return this.mgmt.sendManagementLink(userId, action);
  }

  private readonly logger = new Logger('CheckoutReport');

  /**
   * Diagnostic beacon for a hosted-checkout RETURN outcome (the client posts this
   * when the user lands back on `/onboarding/return`). Purely observability: it
   * writes ONE greppable, correlatable line to the API log and hands back an
   * `eventId` the error page shows the user, so a failed checkout is traceable
   * (`docker compose logs api | grep <eventId>`) instead of a silent redirect.
   * It changes NO entitlement — the webhook stays the single writer.
   */
  @Post('billing/checkout-report')
  reportCheckout(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): { eventId: string } {
    const eventId = `chk_${randomUUID().slice(0, 12)}`;
    const b = (body ?? {}) as Record<string, unknown>;
    // Strip CR/LF (and cap length) from client-supplied fields folded into the
    // single-line log entry, so a crafted value can't forge extra log lines.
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
