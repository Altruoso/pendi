import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { join } from 'node:path';
import { AppController } from './app.controller';
import { DbModule } from './db/db.module';
import { AdminAuthModule } from './auth/admin-auth.module';
import { AdminGuard } from './auth/admin.guard';
import { AuditModule } from './audit/audit.module';
import { ResourcesModule } from './resources/resources.module';
import { SettingsModule } from './settings/settings.module';
import { UsersModule } from './users/users.module';
import { ModerationModule } from './moderation/moderation.module';
import { OverviewModule } from './overview/overview.module';
import { LlmModule } from './llm/llm.module';
import { BillingCoreModule } from './billing/billing-core.module';
import { BillingModule } from './billing/billing.module';

@Module({
  imports: [
    // Load the monorepo-root .env (shared SURREALDB_*/BETTER_AUTH_*/ADMIN_*),
    // then any local .env, then process.env (docker).
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [join(__dirname, '../../../../.env'), '.env'],
    }),
    DbModule,
    AdminAuthModule,
    BillingCoreModule,
    AuditModule,
    ResourcesModule,
    SettingsModule,
    UsersModule,
    ModerationModule,
    OverviewModule,
    LlmModule,
    BillingModule,
  ],
  controllers: [AppController],
  // Default-deny: every route is gated by the admin allowlist unless @Public().
  providers: [{ provide: APP_GUARD, useClass: AdminGuard }],
})
export class AppModule {}
