import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsServiceController } from './integrations-service.controller';
import { IntegrationsService } from './integrations.service';
import { ServiceAuthGuard } from './service-auth.guard';

/**
 * Chat-platform links: the approval handshake, the Settings list, and the
 * short-lived sessions a bot exchanges a link for (docs/BOT.md).
 *
 * Repositories come from the global DbModule and RealtimeService from the global
 * RealtimeModule; AuthModule supplies the Better Auth instance, which mints the
 * sessions and is also what revokes them when a link is disconnected.
 *
 * The service controller is listed FIRST so its `integrations/service/*` paths
 * are matched before the user controller's `:id`, whatever an id happens to
 * look like.
 */
@Module({
  imports: [AuthModule],
  controllers: [IntegrationsServiceController, IntegrationsController],
  providers: [IntegrationsService, ServiceAuthGuard],
})
export class IntegrationsModule {}
