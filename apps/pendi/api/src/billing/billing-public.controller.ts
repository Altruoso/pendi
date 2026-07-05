import { Controller, Get } from '@nestjs/common';
import type { PublicBillingConfig } from '@pendi/types';
import { EntitlementService } from './entitlement.service';

/**
 * Public price slice the checkout UI needs before/around onboarding. No auth —
 * it exposes only the plan price + trial length + enabled flag, nothing
 * sensitive. Region resolution is a future data change (schema is ready).
 */
@Controller('config')
export class BillingPublicController {
  constructor(private readonly ent: EntitlementService) {}

  @Get('billing')
  billing(): Promise<PublicBillingConfig> {
    return this.ent.publicBillingConfig();
  }
}
