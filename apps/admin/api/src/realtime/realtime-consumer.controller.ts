import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { REALTIME_ADMIN_BINDING } from '@pendi/events';
import type { AdminEvent } from '@pendi/types';
import { AdminRealtimeService } from './realtime.service';

/**
 * Receives admin cues off the RabbitMQ bus. A transient, per-instance queue
 * (see `realtimeConsumerOptions`) is bound to the realtime topic exchange with
 * `realtime.admin.#`, so every admin-facing cue published anywhere (billing /
 * code / user / moderation changes, from either API) lands here and is broadcast
 * to the open admin dashboards. `noAck` — best-effort refresh cues.
 *
 * The global AdminGuard skips non-HTTP contexts, so this bus handler is not
 * gated by the bearer allowlist (it consumes from the internal broker, not an
 * external request).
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
