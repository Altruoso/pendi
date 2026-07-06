import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

/**
 * Paywall admin: pricing, token limits, access codes, the subscriber roster,
 * per-user support view, and the per-user subscription actions (disable /
 * cancel / refund / block-for-abuse + unblock). The billing repositories come
 * from the global DbModule; the shared `@pendi/billing` entitlement core is
 * wired IN-PROCESS by the global `BillingCoreModule` so those actions run the
 * exact same hardened writer as the product API. UsersModule is imported for
 * the optional account sign-in ban on a block.
 */
@Module({
  imports: [AuditModule, UsersModule],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
