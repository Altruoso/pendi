// The bot's ear on the DURABLE bus — Pendi speaking first.
//
// Its sibling next door (`live/realtime-consumer.controller.ts`) listens on the
// transient tier, and the two are deliberately not alike:
//
// | | realtime | commands (here) |
// |---|---|---|
// | queue | one per instance, auto-deleting | one shared, durable |
// | replicas | every replica sees every cue | exactly one takes each message |
// | ack | `noAck` — best effort | manual, and mandatory |
// | missing one costs | a card one press behind | a DM that never arrives |
//
// The middle row is why a nudge rides this tier at all: three replicas each
// redrawing their own copy of a focus card is correct, and three replicas each
// sending the same DM is not.
//
// **The bottom-left cell is the one that bites.** These options are
// `noAck: false`, and a handler that does not acknowledge raises nothing
// anywhere — no error, no warning, no dead-letter. `main.ts` sets an explicit
// `prefetchCount`, so the window fills with unacknowledged messages and the
// broker stops delivering to this consumer; the symptom is a bot that handled a
// few nudges and then went quiet, which looks like a Discord problem, a linking
// problem, or a publisher problem, and is none of them.
//
// That bound is what makes the symptom that legible, and it is worth knowing
// why: Nest's default prefetch is 0, meaning UNLIMITED, and under that default a
// non-acking consumer never stops receiving at all. Nor does the queue's TTL
// clean up after it — `x-message-ttl` expires messages waiting in the READY
// state, and a delivered-but-unacked message has left it, so it is not expired
// while it is outstanding. It stays owned by the channel until the channel
// closes, at which point the whole outstanding set is requeued at once — and
// then almost entirely dropped, because a requeued message keeps its ORIGINAL
// expiry, and anything already past `CHAT_NUDGE_TTL_MS` is discarded when it
// reaches the head rather than redelivered. So the unbounded version of this
// failure has no threshold to observe at ANY point: nothing looks wrong, the
// backlog is invisible while it grows, and what it finally costs is silence
// rather than a burst — every nudge held longer than ten minutes gone without a
// line anywhere. So the ack sits in a `finally`: after a delivery, after a
// decision not to deliver, and after a thrown handler alike.
//
// **Nothing is ever nacked or requeued**, and that is the same decision rather
// than a second one. A nudge is worth ten minutes ("your block starts in ten
// minutes" delivered late is a wrong message, not a stale one), so a redelivery
// is only ever a second chance at something already past — and the notice's real
// record was written before the publish: the inbox row exists, and every
// registered device already heard. Losing one here loses nothing that only lived
// here.

import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { chatNudgeKey, type ChatNudgeEnvelope } from '@pendi/events';
import { NudgeService } from './nudge.service';

/** The sliver of amqplib's channel this file uses. Typed here because
 *  `RmqContext.getChannelRef()` is `any`, and an `any` that reaches an ack is an
 *  ack that can be silently misspelled. */
interface AckChannel {
  ack(message: unknown): void;
}

@Controller()
export class NudgeConsumerController {
  private readonly log = new Logger(NudgeConsumerController.name);

  constructor(private readonly nudges: NudgeService) {}

  @EventPattern(chatNudgeKey('discord'))
  async handleNudge(
    @Payload() envelope: ChatNudgeEnvelope,
    @Ctx() ctx: RmqContext,
  ): Promise<void> {
    try {
      await this.nudges.deliver(envelope);
    } catch (err) {
      // The service is written not to throw for anything a caller could act on,
      // so this is the residual case — a bug, not a bad nudge. It still must not
      // escape, because an unhandled rejection here would take the ack with it
      // and stop the queue for everybody.
      this.log.error(`Nudge handler threw: ${String(err)}`);
    } finally {
      this.acknowledge(ctx);
    }
  }

  /**
   * Acknowledge the message, whatever happened to it.
   *
   * Defensive about the context itself: a test harness or a future transport may
   * hand over something without a channel, and an ack that throws inside a
   * `finally` would replace the real error with its own.
   */
  private acknowledge(ctx: RmqContext): void {
    try {
      const channel = ctx.getChannelRef() as AckChannel | undefined;
      const message = ctx.getMessage();
      if (!channel || typeof channel.ack !== 'function' || !message) {
        this.log.warn('Nudge arrived with no channel to acknowledge it on.');
        return;
      }
      channel.ack(message);
    } catch (err) {
      // Nothing left to do but say so. An unacknowledged message here is the
      // exact failure this file's header describes, so it gets an error line
      // naming it rather than a debug one.
      this.log.error(
        `Nudge could not be acknowledged — this consumer stops receiving once the prefetch window fills: ${String(err)}`,
      );
    }
  }
}
