import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import {
  REALTIME_USER_BINDING,
  type RealtimeUserEnvelope,
} from '@pendi/events';
import { LiveViewRegistry } from './live-view.registry';

/**
 * The bot's ear on the realtime bus.
 *
 * A transient, per-instance queue bound to `realtime.user.#` (see
 * `realtimeConsumerOptions`), so every user-facing cue published anywhere —
 * the app pausing a timer, a phone stopping one — reaches this process too.
 * `noAck` is on: these are refresh cues, not work, and a missed one costs a
 * card that is one press behind rather than data.
 *
 * **This is the bot's realtime path, not `FocusWatcher`.** The core ships a
 * watcher that opens an SSE connection per watched user, which is the right
 * answer for a third-party bot reaching a Pendi it does not run. This bot runs
 * inside the deployment and can consume the bus directly: one queue for every
 * person instead of one connection each.
 *
 * Almost every cue is about somebody with no card on screen, and the registry
 * drops those before doing any work — which is what makes listening to
 * everyone's cues affordable.
 */
@Controller()
export class BotRealtimeConsumerController {
  private readonly log = new Logger(BotRealtimeConsumerController.name);

  constructor(private readonly live: LiveViewRegistry) {}

  @EventPattern(REALTIME_USER_BINDING)
  async handleUserCue(
    @Payload() env: RealtimeUserEnvelope,
    @Ctx() _ctx: RmqContext,
  ): Promise<void> {
    try {
      if (env?.event?.type !== 'focus.changed') return;
      // A broadcast (no user id) is a global change — never one person's timer.
      if (!env.userId) return;
      await this.live.onFocusChanged(env.userId);
    } catch (e) {
      this.log.debug(`Bad realtime bus cue: ${String(e)}`);
    }
  }
}
