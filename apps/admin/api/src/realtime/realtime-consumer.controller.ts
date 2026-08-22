import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { REALTIME_ADMIN_BINDING } from '@pendi/events';
import type { AdminEvent } from '@pendi/types';
import { AdminRealtimeService } from './realtime.service';

/**
 * Admin cues off the bus, from either API, broadcast to the open dashboards.
 * `noAck`, because these are best-effort refresh cues.
 *
 * The global `AdminGuard` skips non-HTTP contexts, so this handler is NOT gated
 * by the bearer allowlist — it consumes from the internal broker, never an
 * external request.
 */
@Controller()
export class AdminRealtimeConsumerController {
  private readonly log = new Logger(AdminRealtimeConsumerController.name);

  constructor(private readonly hub: AdminRealtimeService) {}

  @EventPattern(REALTIME_ADMIN_BINDING)
  handleAdminCue(@Payload() event: AdminEvent, @Ctx() _ctx: RmqContext): void {
    try {
      if (event?.type) this.hub.broadcast(event);
    } catch (e) {
      this.log.debug(`Bad admin bus cue: ${String(e)}`);
    }
  }
}
