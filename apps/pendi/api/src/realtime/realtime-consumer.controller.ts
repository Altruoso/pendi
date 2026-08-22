import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import {
  REALTIME_USER_BINDING,
  type RealtimeUserEnvelope,
} from '@pendi/events';
import { RealtimeService } from './realtime.service';

/**
 * The receiving half of the cross-process realtime bridge: a cue published
 * anywhere lands here and reaches that user's LOCAL SSE sockets. `noAck` is on,
 * because these are best-effort refresh cues and never trusted data.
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
      else this.realtime.emitToAll(env.event);
    } catch (e) {
      this.log.debug(`Bad realtime bus cue: ${String(e)}`);
    }
  }
}
