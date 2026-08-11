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
 * The two controllers cannot shadow each other: a `:id` param never matches
 * across a `/`, so `integrations/service/link` is unreachable from
 * `integrations/:id` regardless of declaration order. The ordering that DOES
 * matter is within the user controller, where the static routes are declared
 * above its `:id` — the note lives there, beside the routes it constrains.
 */
@Module({
  imports: [AuthModule],
  controllers: [IntegrationsServiceController, IntegrationsController],
  providers: [IntegrationsService, ServiceAuthGuard],
})
export class IntegrationsModule {}
