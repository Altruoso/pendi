import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import {
  REALTIME_USER_BINDING,
  type RealtimeUserEnvelope,
} from '@pendi/events';
import { RealtimeService } from './realtime.service';

/**
 * The receiving half of the cross-process realtime bridge, over the RabbitMQ
 * bus. A transient, per-instance queue (see `realtimeConsumerOptions`) is bound
 * to the realtime topic exchange with `realtime.user.#`, so every user-facing
 * cue published anywhere (this app, or the admin API for an entitlement change)
 * lands here and is delivered to that user's LOCAL SSE sockets. `noAck` is on —
 * these are best-effort refresh cues, never trusted data.
 *
 * This replaces the old Valkey `realtime:emit` pub/sub subscriber; the SSE
 * last-mile (RealtimeController + RealtimeService) is unchanged.
 */
@Controller()
export class RealtimeConsumerController {
  private readonly log = new Logger(RealtimeConsumerController.name);

  constructor(private readonly realtime: RealtimeService) {}

  @EventPattern(REALTIME_USER_BINDING)
  handleUserCue(
    @Payload() env: RealtimeUserEnvelope,
    @Ctx() _ctx: RmqContext,
  ): void {
    try {
      if (!env?.event) return;
      if (env.userId) this.realtime.emitToUser(env.userId, env.event);
      // No userId → a broadcast to every connected user (global changes).
      else this.realtime.emitToAll(env.event);
    } catch (e) {
      this.log.debug(`Bad realtime bus cue: ${String(e)}`);
    }
  }
}
