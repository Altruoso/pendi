import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import type { CancelMode } from '@pendi/billing';
import type {
  AccessCode,
  BillingConfig,
  LimitsConfig,
  SubscriptionRecord,
  UserTimelineView,
} from '@pendi/types';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import {
  type BillingAlertsView,
  BillingService,
  type UserBillingView,
} from './billing.service';

/**
 * Every route is admin-guarded by the app-wide `AdminGuard`, and every mutation
 * is audit-logged in the service.
 */
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('pricing')
  getPricing(): Promise<BillingConfig> {
    return this.billing.getBilling();
  }

  @Put('pricing')
  setPricing(
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<BillingConfig> {
    return this.billing.setBilling(body, admin);
  }

  /** Env-seeded, and what the pricing editor resets TO. */
  @Get('pricing/defaults')
  productDefaults(): { dodo?: string; ios?: string; android?: string } {
    return this.billing.productIdDefaults();
  }

  @Get('limits')
  getLimits(): Promise<LimitsConfig> {
    return this.billing.getLimits();
  }

  @Put('limits')
  setLimits(
    @Body() body: unknown,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<LimitsConfig> {
    return this.billing.setLimits(body, admin);
  }

  @Get('codes')
  listCodes(): Promise<AccessCode[]> {
    return this.billing.listCodes();
  }

  @Post('codes')
  createCode(
    @Body()
    body: {
      code?: string;
      kind: string;
      value?: number;
      maxRedemptions?: number;
      expiresAt?: string;
      note?: string;
    },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<AccessCode> {
    return this.billing.createCode(body, admin);
  }

  @Post('codes/:id/revoke')
  revokeCode(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<AccessCode> {
    return this.billing.revokeCode(id, admin);
  }

  @Get('subscriptions')
  listSubscriptions(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
    @Query('tier') tier?: string,
    @Query('status') status?: string,
    @Query('source') source?: string,
    @Query('flag') flag?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
  ) {
    return this.billing.listSubscriptions({
      page,
      pageSize,
      q,
      tier,
      status,
      source,
      flag,
      sort,
      dir,
    });
  }

  @Get('usage')
  usage(@Query('days') days?: string, @Query('top') top?: string) {
    return this.billing.usageOverview(days, top);
  }

  /** Derived at READ time; the service holds the rules. */
  @Get('alerts')
  billingAlerts(): Promise<BillingAlertsView> {
    return this.billing.billingAlerts();
  }

  /** Only a PERSISTED (orphaned-revocation) alert can be acknowledged. */
  @Post('alerts/:id/ack')
  ackAlert(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<{ ok: true }> {
    return this.billing.ackAlert(id, admin);
  }

  /** `:id` may be a user id OR an email here; mutations take ids only. */
  @Get('users/:id')
  async userBilling(@Param('id') id: string): Promise<UserBillingView> {
    return this.billing.userBilling(await this.billing.resolveUserId(id));
  }

  /** Normalized event history, provider-agnostic (#131). */
  @Get('users/:id/timeline')
  async userTimeline(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('before') before?: string,
  ): Promise<UserTimelineView> {
    return this.billing.userTimeline(await this.billing.resolveUserId(id), {
      limit: limit ? Number(limit) : undefined,
      before: before || undefined,
    });
  }

  @Post('users/:id/comp')
  grantComp(
    @Param('id') id: string,
    @Body() body: { kind?: string; days?: number; note?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<SubscriptionRecord | null> {
    return this.billing.grantComp(id, body, admin);
  }

  @Post('users/:id/comp/revoke')
  revokeComp(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<SubscriptionRecord | null> {
    return this.billing.revokeComp(id, admin);
  }

  @Post('users/:id/note')
  addNote(
    @Param('id') id: string,
    @Body() body: { note?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<{ ok: true }> {
    return this.billing.addNote(id, body?.note ?? '', admin);
  }

  /** The no-AI state immediately, billing UNTOUCHED. */
  @Post('users/:id/disable')
  disableAi(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.disableAi(id, admin);
  }

  /** Cancels at the PROVIDER, not just locally. */
  @Post('users/:id/cancel')
  cancelSub(
    @Param('id') id: string,
    @Body() body: { mode?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    const mode: CancelMode =
      body?.mode === 'period_end' ? 'period_end' : 'immediate';
    return this.billing.cancel(id, mode, admin);
  }

  /** The latest charge: full, or partial when `amount` is given (minor units). */
  @Post('users/:id/refund')
  refund(
    @Param('id') id: string,
    @Body() body: { amount?: number; reason?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.refund(
      id,
      { amount: body?.amount, reason: body?.reason },
      admin,
    );
  }

  /** Cuts off AI and billing AND denies re-signup; `banAccount` also bars
   *  sign-in. */
  @Post('users/:id/block')
  block(
    @Param('id') id: string,
    @Body() body: { banAccount?: boolean; reason?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.block(
      id,
      { banAccount: !!body?.banAccount, reason: body?.reason },
      admin,
    );
  }

  /** `unban` is separate: lifting the block does not lift a sign-in ban. */
  @Post('users/:id/unblock')
  unblock(
    @Param('id') id: string,
    @Body() body: { unban?: boolean },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.unblock(id, { unban: !!body?.unban }, admin);
  }

  /** Re-pulls live provider state and re-runs the money-safe reconcile, to heal
   *  a record that drifted. */
  @Post('users/:id/resync')
  resync(
    @Param('id') id: string,
    @Body() body: { provider?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.resync(id, body?.provider ?? '', admin);
  }

  /** Clears the TRIAL history, where unblock clears only the abuse tombstone. */
  @Post('users/:id/reset-trial')
  resetTrial(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.resetTrial(id, admin);
  }

  /** While allowed, this user's SANDBOX store receipts grant entitlement in
   *  production. A QA escape hatch that needs no redeploy. */
  @Post('users/:id/sandbox')
  setSandboxAllowance(
    @Param('id') id: string,
    @Body() body: { allowed?: boolean },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.setSandboxAllowance(id, !!body?.allowed, admin);
  }
}
