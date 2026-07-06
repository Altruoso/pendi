import type { AdminEvent, RealtimeEvent } from "@pendi/types";

/**
 * The cross-process event-bus contracts, shared by every publisher and consumer
 * so the two never drift. See the package README / the `rabbitmq-event-bus`
 * plan for the "one broker, two patterns" model.
 */

// --- Exchanges -------------------------------------------------------------

/**
 * Live-UI fan-out. A topic exchange whose consumers each bind a TRANSIENT,
 * per-instance queue — so every API instance receives every matching event and
 * pushes it to its own SSE sockets. Best-effort by design: a closed browser (or
 * a down instance) simply re-syncs on reconnect, so nothing here is durable.
 */
export const REALTIME_EXCHANGE = "pendi.realtime";

/**
 * Reliable service-to-service commands (future: promo token grants, reward
 * flows, a Discord-URL broadcast). A topic exchange feeding DURABLE queues with
 * acks — process-once guarantees that survive a consumer restart. Scaffolded via
 * {@link commandConsumerOptions} + `EventsPublisher.sendCommand`; no handlers
 * are wired yet.
 */
export const COMMANDS_EXCHANGE = "pendi.commands";

// --- Routing keys (published) ---------------------------------------------

/**
 * Per-user realtime cue. The user id rides in BOTH the routing key (targeting,
 * observability) and the payload — consumers read it from the payload, so a user
 * id containing dots never breaks delivery (the `#` binding still matches).
 */
export const realtimeUserKey = (userId: string): string =>
  `realtime.user.${userId}`;

/** A realtime cue meant for every connected user (e.g. a global setting change). */
export const REALTIME_USER_BROADCAST = "realtime.user.broadcast";

/** An admin-dashboard cue. The `type` may itself contain dots (e.g.
 *  `billing.changed`); consumers bind with `#` and read the payload's `type`. */
export const realtimeAdminKey = (type: AdminEvent["type"]): string =>
  `realtime.admin.${type}`;

// --- Binding patterns (consumed) ------------------------------------------

/** Every `realtime.user.*` cue, dotted user ids included (`#` = 0+ words). */
export const REALTIME_USER_BINDING = "realtime.user.#";
/** Every `realtime.admin.*` cue, dotted types included. */
export const REALTIME_ADMIN_BINDING = "realtime.admin.#";

// --- Payload envelopes -----------------------------------------------------

/**
 * Wire shape for a realtime user cue. `userId` present → deliver to that user's
 * sockets; absent → a broadcast to all connected users. `event` is the coarse
 * {@link RealtimeEvent} the client already knows how to act on (it never trusts
 * the payload — it refetches the authoritative state).
 */
export interface RealtimeUserEnvelope {
  userId?: string;
  event: RealtimeEvent;
}

/** DI token for the RabbitMQ `ClientProxy` the {@link EventsPublisher} wraps. */
export const EVENTS_CLIENT = "PENDI_EVENTS_CLIENT";
