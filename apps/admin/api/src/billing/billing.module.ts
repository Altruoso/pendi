import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

/**
 * Paywall admin. Every per-user subscription action runs through the shared
 * `@pendi/billing` core the product API uses, wired in-process by the global
 * `BillingCoreModule` — never a second writer against the same rows.
 */
@Module({
  imports: [AuditModule, UsersModule],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
