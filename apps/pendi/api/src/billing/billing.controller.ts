import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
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
import { EntitlementService } from './entitlement.service';

/**
 * The authenticated entitlement surface. Entitlement is GLOBAL — one record per
 * user — so these read/reconcile the same source of truth regardless of client
 * platform. Management (checkout/portal/cancel) is provider-specific and lives
 * in the provider issues (#98 Dodo; #99/#100 stores).
 */
@Controller()
@UseGuards(AuthGuard)
export class BillingController {
  constructor(
    private readonly ent: EntitlementService,
    private readonly mgmt: BillingManagementService,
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
   * Reconcile a store purchase (iOS/Android/macOS all validate through
   * RevenueCat). The server never trusts the client receipt — it pulls the
   * authoritative state via RC's REST API and applies it.
   */
  @Post('billing/iap/validate')
  validate(
    @Body() body: unknown,
    @CurrentUserId() userId: string,
  ): Promise<EntitlementDTO> {
    const parsed = IapValidateRequest.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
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
}
