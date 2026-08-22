import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsServiceController } from './integrations-service.controller';
import { IntegrationsService } from './integrations.service';
import { ServiceAuthGuard } from './service-auth.guard';

/**
 * Chat-platform links (docs/BOT.md). `AuthModule` supplies the Better Auth
 * instance, which both mints a bot's session and revokes it when a link is
 * disconnected.
 */
@Module({
  imports: [AuthModule],
  controllers: [IntegrationsServiceController, IntegrationsController],
  providers: [IntegrationsService, ServiceAuthGuard],
})
export class IntegrationsModule {}
