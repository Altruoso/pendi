import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

/**
 * Paywall admin: pricing, token limits, access codes, per-user support view.
 * The billing repositories come from the global DbModule (see its sharedRepos).
 */
@Module({
  imports: [AuditModule],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
