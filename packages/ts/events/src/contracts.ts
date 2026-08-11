import type {
  AdminEvent,
  ChatPlatformKind,
  PushNotificationData,
  RealtimeEvent,
} from "@pendi/types";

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
 * Reliable service-to-service work. A topic exchange feeding DURABLE queues with
 * acks — process-once guarantees that survive a consumer restart, carrying
 * messages that survive a broker one (the publisher marks them persistent).
 *
 * Its first tenant is the chat nudge ({@link chatNudgeKey}): Pendi deciding a
 * person should hear something, addressed to the platform identity that will say
 * it. Published by `CommandsPublisher`, consumed with
 * {@link commandConsumerOptions}. The handler belongs to a platform ADAPTER —
 * nothing in this repo's APIs consumes this exchange, and nothing here should:
 * a durable queue is the wrong shape for a cue the local process could just
 * emit to itself.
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

/**
 * A proactive nudge for one chat platform's adapter, on
 * {@link COMMANDS_EXCHANGE}. This IS the binding key too: a `ChatPlatformKind`
 * value is a single dot-free word, so a consumer binds `chatNudgeKey(itsOwn)`
 * and there is deliberately no `chat.nudge.#` constant to reach for. An adapter
 * that bound the wildcard would fill a DURABLE queue with work it cannot do —
 * nudges for a platform it does not speak — and then have to choose between
 * discarding another platform's messages and requeueing them forever. Bind the
 * one key you can answer.
 *
 * Keyed by platform for the ordinary reason (AI.md, provider-agnostic shapes):
 * adding Slack is a new enum value and a new consumer, never a change here.
 *
 * **Not the realtime exchange, and the difference is the whole point.** That one
 * is transient, `noAck`, auto-deleting, and every replica binds its OWN queue —
 * three replicas of an adapter would each receive the nudge and each send the
 * DM. Here one durable queue is shared, so exactly one replica takes each
 * message, and a nudge published while the adapter is down for a deploy is
 * waiting when it comes back rather than gone.
 */
export const chatNudgeKey = (platform: ChatPlatformKind): string =>
  `chat.nudge.${platform}`;

/**
 * The durable queue an adapter binds for its own nudges — the `queue` argument
 * to {@link commandConsumerOptions}. Named per platform because a durable queue
 * is SHARED across every consumer that binds it: two platforms on one name would
 * take turns eating each other's DMs.
 *
 * Durable means AT-LEAST-once, never exactly-once: a redelivery after an ack
 * that did not land is a second DM, not a lost one. `data.collapseKey`, where
 * the publisher set one, is the sender saying "this is the same notification"
 * (Pendi's inbox already dedupes on it), so it is the key an adapter should hold
 * a short suppression window against rather than inventing its own.
 */
export const chatNudgeQueue = (platform: ChatPlatformKind): string =>
  `pendi.commands.chat-nudge.${platform}`;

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

/**
 * Wire shape for one proactive nudge to one chat identity — "your Deep Work
 * block starts in ten minutes", said in the place the person already is.
 *
 * **Why it lives here rather than in `@pendi/types`.** This file already draws
 * the line: `RealtimeEvent` and `AdminEvent` — what happened — are `@pendi/types`;
 * {@link RealtimeUserEnvelope} — how it is addressed on the bus — is here. A
 * nudge falls on the same side. Its MEANING is `PushNotificationData`, the bag
 * every device push already carries, and this is only the addressing wrapped
 * around it. Nothing persists this shape, no HTTP route accepts it, no client
 * renders it; it exists between one publisher and one consumer, which is exactly
 * the set of things that must change in lockstep with {@link chatNudgeKey}.
 *
 * **Reusing the push vocabulary is the point, not a shortcut.** `title` / `body`
 * / `data` is the same triple the FCM, APNs and Web Push senders take. A chat DM
 * is therefore a further audience for a notice Pendi already decided to send —
 * subject to the same categories, the same per-user preferences, the same quiet
 * hours and the same inbox row — and not a second notification system with its
 * own copy and its own drift.
 *
 * **The publisher says what a nudge is ABOUT; the adapter decides what it looks
 * like.** `data.kind` (plus `entityId`) is a semantic — "a plan block is
 * starting, this one" — and turning that into buttons, an embed, or a plain line
 * of text is the adapter's call. Nothing on this wire may name a component, a
 * label or a button id: the API cannot know what a given platform can draw, the
 * two deploy on separate clocks, and the moment one button's id is minted here
 * every future platform inherits one platform's idea of a message.
 *
 * **No Pendi user id, deliberately.** A bot is addressed by platform identity
 * and is never told who that is on our side (docs/BOT.md § "Service auth: the
 * secret, and how little it buys"). A durable queue full of
 * `{ userId, title, body }` would hand the adapter — and anyone who can read the
 * broker — precisely the identity-to-person mapping the lookup route refuses to
 * serve. Resolving a user to their linked identities is Pendi's half of the job,
 * and it happens before the publish.
 */
export interface ChatNudgeEnvelope {
  /** Which platform's adapter this is for. Matches the routing key's platform;
   *  carried in the payload too so a consumer never has to parse its own key. */
  platform: ChatPlatformKind;
  /** The platform's OWN id for the account (a Discord snowflake, …) — the same
   *  opaque string `IntegrationLink.platformUserId` stores. */
  platformUserId: string;
  /** One short line, the notice's headline. Already localized/authored by the
   *  sender; an adapter renders it, never rewrites it. */
  title: string;
  /** The notice's body, same provenance as {@link title}. */
  body: string;
  /** What the notice is about, and where a tap should land. The adapter reads
   *  `kind` to choose a rendering and `entityId` to address it. */
  data: PushNotificationData;
}

/** DI token for the RabbitMQ `ClientProxy` the {@link EventsPublisher} wraps. */
export const EVENTS_CLIENT = "PENDI_EVENTS_CLIENT";

/**
 * DI token for the RabbitMQ `ClientProxy` the durable `CommandsPublisher` wraps.
 *
 * A SECOND client, not a parameter on the first: a `ClientProxy` is configured
 * with exactly one exchange, and these two want opposite guarantees (transient
 * fan-out vs. persistent, acked, one-consumer work). Publishing to both tiers is
 * two clients or it is neither.
 */
export const COMMANDS_CLIENT = "PENDI_COMMANDS_CLIENT";
