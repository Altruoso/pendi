import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  Optional,
} from "@nestjs/common";
import type { ClientProxy } from "@nestjs/microservices";
import type { AdminEvent, RealtimeEvent } from "@pendi/types";
import {
  EVENTS_CLIENT,
  REALTIME_USER_BROADCAST,
  realtimeAdminKey,
  realtimeUserKey,
  type RealtimeUserEnvelope,
} from "./contracts";

/**
 * The single fire-and-forget publisher onto the realtime topic exchange. Wraps a
 * RabbitMQ `ClientProxy`; every method is best-effort and never throws into the
 * caller (a bus outage must not be load-bearing on a money path).
 *
 * Its `emitToUser` / `emitToAdmins` shape structurally satisfies the billing
 * `BillingRealtime` port, so each app binds `BILLING_REALTIME` straight to this
 * instance — the `EntitlementService` needs no change.
 *
 * When no broker is configured the client is absent and every method no-ops, so
 * the whole feature degrades cleanly (SSE still connects; clients refresh by
 * navigation).
 *
 * NOTE: this publisher is bound to the REALTIME topic exchange only. The durable
 * command tier (future reward/promo flows) rides a SEPARATE exchange
 * (`COMMANDS_EXCHANGE`) with acks — it needs its own client and is intentionally
 * NOT wired here yet; add a dedicated durable publisher when the first command
 * handler lands, so a command can never leak onto the best-effort realtime path.
 */
@Injectable()
export class EventsPublisher
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  constructor(
    @Optional()
    @Inject(EVENTS_CLIENT)
    private readonly client: ClientProxy | null = null,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Eagerly open the connection so the first event isn't racing a cold
    // connect. amqp-connection-manager keeps it up and reconnects on drop.
    if (this.client) await this.client.connect().catch(() => undefined);
  }

  async onApplicationShutdown(): Promise<void> {
    // The client is created via ClientProxyFactory (not ClientsModule), so Nest
    // won't auto-close it — tear the AMQP connection down cleanly on shutdown.
    await this.client?.close().catch(() => undefined);
  }

  /** Coarse "your entitlement/state changed" cue to one user's SSE sockets. */
  emitToUser(userId: string, event: RealtimeEvent): void {
    const env: RealtimeUserEnvelope = { userId, event };
    this.publish(realtimeUserKey(userId), env);
  }

  /** The same cue to every connected user (global setting changes). */
  emitToAllUsers(event: RealtimeEvent): void {
    const env: RealtimeUserEnvelope = { event };
    this.publish(REALTIME_USER_BROADCAST, env);
  }

  /** A refresh cue to every open admin dashboard. */
  emitToAdmins(event: AdminEvent): void {
    this.publish(realtimeAdminKey(event.type), event);
  }

  private publish(routingKey: string, payload: unknown): void {
    if (!this.client) return;
    // `emit` is cold — it only fires on subscribe. Fire-and-forget: subscribe,
    // swallow errors (best-effort), let it complete after the publish.
    try {
      this.client
        .emit(routingKey, payload)
        .subscribe({ error: () => undefined });
    } catch {
      // Never let a realtime cue break the request that triggered it.
    }
  }
}
