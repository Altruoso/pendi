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
 * Paywall admin: pricing, per-tier token limits, access codes, and a per-user
 * support view. Mounted at /admin/api/billing. Every route is admin-guarded by
 * the app-wide AdminGuard; every mutation is audit-logged in the service.
 */
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  // ── Pricing (config:billing) ───────────────────────────────────────────────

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

  /** Env-seeded product-id defaults the pricing editor shows + resets to. */
  @Get('pricing/defaults')
  productDefaults(): { dodo?: string; ios?: string; android?: string } {
    return this.billing.productIdDefaults();
  }

  // ── Limits (config:limits) ──────────────────────────────────────────────────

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

  // ── Access codes ────────────────────────────────────────────────────────────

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

  // ── Subscriber roster + instance-wide metering ──────────────────────────────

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

  // ── Operator-attention alerts ───────────────────────────────────────────────

  /** Everything needing a human: duplicate billing, store subs still charging
   *  blocked accounts, stuck deletion cancels, orphaned revocations, config
   *  health. Derived at read time — see the service for the exact rules. */
  @Get('alerts')
  billingAlerts(): Promise<BillingAlertsView> {
    return this.billing.billingAlerts();
  }

  /** Acknowledge a persisted (orphaned-revocation) alert. Audit-logged. */
  @Post('alerts/:id/ack')
  ackAlert(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<{ ok: true }> {
    return this.billing.ackAlert(id, admin);
  }

  // ── Per-user support ────────────────────────────────────────────────────────

  /** Read view; `:id` may be a user id OR an email (mutations take ids only). */
  @Get('users/:id')
  async userBilling(@Param('id') id: string): Promise<UserBillingView> {
    return this.billing.userBilling(await this.billing.resolveUserId(id));
  }

  /** RevenueCat-style normalized event history for one user (#131). */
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

  // ── Subscription actions (support + abuse prevention) ───────────────────────

  /** Put the user into the no-AI state immediately (billing untouched). */
  @Post('users/:id/disable')
  disableAi(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.disableAi(id, admin);
  }

  /** Cancel the paying subscription at the provider (immediate or period_end). */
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

  /** Refund the latest Dodo charge — full, or partial when `amount` (minor units). */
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

  /** Abuse block: cut off AI + billing + deny re-signup; optionally ban sign-in. */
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

  /** Lift an abuse block; optionally also lift the account sign-in ban. */
  @Post('users/:id/unblock')
  unblock(
    @Param('id') id: string,
    @Body() body: { unban?: boolean },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.unblock(id, { unban: !!body?.unban }, admin);
  }

  /** Re-pull the live provider state (dodo/rc) and re-run the money-safe reconcile
   *  to heal a record that drifted from the provider. */
  @Post('users/:id/resync')
  resync(
    @Param('id') id: string,
    @Body() body: { provider?: string },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.resync(id, body?.provider ?? '', admin);
  }

  /** Wipe this identity's one-trial window so it may start a fresh free trial
   *  (support goodwill / a mistakenly-opened window). Unlike unblock, which
   *  only clears the abuse tombstone, this clears the trial history. */
  @Post('users/:id/reset-trial')
  resetTrial(
    @Param('id') id: string,
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.resetTrial(id, admin);
  }

  /** Toggle the runtime sandbox allowlist: while allowed, this user's SANDBOX
   *  store receipts (license testers / TestFlight) grant entitlement in
   *  production. QA escape hatch — replaces the env-var + redeploy dance. */
  @Post('users/:id/sandbox')
  setSandboxAllowance(
    @Param('id') id: string,
    @Body() body: { allowed?: boolean },
    @CurrentAdmin() admin: AdminContext,
  ): Promise<UserBillingView> {
    return this.billing.setSandboxAllowance(id, !!body?.allowed, admin);
  }
}
