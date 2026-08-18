import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  Optional,
} from "@nestjs/common";
import type { ClientProxy } from "@nestjs/microservices";
import {
  type ChatNudgeEnvelope,
  chatNudgeKey,
  COMMANDS_CLIENT,
  toChatNudgeData,
} from "./contracts";

/**
 * The durable tier's publisher: work that must not be dropped, onto
 * `COMMANDS_EXCHANGE`.
 *
 * **A sibling of `EventsPublisher`, not a method on it.** A `ClientProxy` is
 * configured with exactly one exchange, and the two tiers want opposite things:
 * a realtime cue is transient, fanned out to every replica, and cheap to miss
 * (every reader re-reads the authoritative state anyway); a nudge is persistent,
 * taken by exactly one replica, and a missed one is a person who was never told.
 * Sharing a client would have meant sharing whichever guarantees were configured
 * last, and a command quietly leaking onto the best-effort path.
 *
 * **Still best-effort at the CALL SITE.** No method throws, and with no broker
 * configured the client is absent and every publish no-ops — the same clean
 * degradation the realtime side has. The durability bought here is the broker's
 * (persistent message, durable queue, manual ack), not a promise this process
 * can make on its own: a publish onto a topic exchange with NO bound queue is
 * discarded by RabbitMQ, which is exactly what a nudge sent while no adapter has
 * ever run looks like. Callers must stay survivable on that — Pendi's notifier
 * writes the inbox row before it ever reaches this class, so the notice is
 * waiting in the app whatever the bus did with the copy addressed to a bot.
 */
@Injectable()
export class CommandsPublisher
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  constructor(
    @Optional()
    @Inject(COMMANDS_CLIENT)
    private readonly client: ClientProxy | null = null,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Eagerly open the connection so the first nudge isn't racing a cold
    // connect. amqp-connection-manager keeps it up and reconnects on drop.
    if (this.client) await this.client.connect().catch(() => undefined);
  }

  async onApplicationShutdown(): Promise<void> {
    // Created via ClientProxyFactory (not ClientsModule), so Nest won't
    // auto-close it — tear the AMQP connection down cleanly on shutdown.
    await this.client?.close().catch(() => undefined);
  }

  /**
   * Hand one nudge to the platform adapter that can say it.
   *
   * Deliberately a NAMED method rather than a general `send(routingKey, …)`:
   * the routing key is this package's business, and a caller that could choose
   * one could address a queue no adapter binds. Returns nothing — "the broker
   * accepted this" is the strongest fact available here, and it is not the same
   * fact as "the person saw it", so reporting it as a boolean would invite a
   * caller to treat one as the other.
   *
   * The payload is re-sealed through `toChatNudgeData` on the way out. That is
   * belt AND braces on purpose: `ChatNudgeData` is structurally satisfied by the
   * wider `PushNotificationData`, so a caller can hand this method a bag full of
   * `actorId` with the compiler's blessing. Sealing at the last point before the
   * wire means the guarantee holds however the envelope was built, rather than
   * resting on every future caller having read the doc comment.
   */
  sendChatNudge(nudge: ChatNudgeEnvelope): void {
    const sealed: ChatNudgeEnvelope = {
      platform: nudge.platform,
      platformUserId: nudge.platformUserId,
      title: nudge.title,
      body: nudge.body,
      data: toChatNudgeData(nudge.data),
    };
    this.publish(chatNudgeKey(sealed.platform), sealed);
  }

  private publish(routingKey: string, payload: unknown): void {
    if (!this.client) return;
    // `emit` is cold — it only fires on subscribe. Fire-and-forget: subscribe,
    // swallow errors, let it complete after the publish.
    try {
      this.client
        .emit(routingKey, payload)
        .subscribe({ error: () => undefined });
    } catch {
      // Never let a bus outage break the work that decided to nudge.
    }
  }
}
