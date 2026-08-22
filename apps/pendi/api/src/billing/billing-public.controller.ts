import { Controller, Get } from '@nestjs/common';
import type { PublicBillingConfig } from '@pendi/types';
import { EntitlementService } from '@pendi/billing';

/**
 * UNAUTHENTICATED: the checkout UI needs a price before an account exists, and
 * the plan price, trial length and enabled flag are all this may ever carry.
 */
@Controller('config')
export class BillingPublicController {
  constructor(private readonly ent: EntitlementService) {}

  @Get('billing')
  billing(): Promise<PublicBillingConfig> {
    return this.ent.publicBillingConfig();
  }
}
