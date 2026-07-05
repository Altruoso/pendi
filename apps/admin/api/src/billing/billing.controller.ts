import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import type {
  AccessCode,
  BillingConfig,
  LimitsConfig,
  SubscriptionRecord,
} from '@pendi/types';
import { CurrentAdmin } from '../auth/current-admin.decorator';
import type { AdminContext } from '../common/admin-request';
import { BillingService, type UserBillingView } from './billing.service';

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

  // ── Per-user support ────────────────────────────────────────────────────────

  @Get('users/:id')
  userBilling(@Param('id') id: string): Promise<UserBillingView> {
    return this.billing.userBilling(id);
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
}
