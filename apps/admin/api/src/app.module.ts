import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventsModule } from '@pendi/events';
import { join } from 'node:path';
import { AppController } from './app.controller';
import { DbModule } from './db/db.module';
import { AdminRealtimeModule } from './realtime/realtime.module';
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
    // Root .env first, then a local one, then process.env — so a container's
    // environment wins over both files.
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [join(__dirname, '../../../../.env'), '.env'],
    }),
    EventsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        url: config.get<string>('RABBITMQ_URL'),
      }),
    }),
    DbModule,
    AdminAuthModule,
    BillingCoreModule,
    AdminRealtimeModule,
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
  // Default-deny: every route is gated unless it says `@Public()`.
  providers: [{ provide: APP_GUARD, useClass: AdminGuard }],
})
export class AppModule {}
