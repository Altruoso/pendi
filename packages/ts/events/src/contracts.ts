import { createHash } from "node:crypto";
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
 * {@link COMMANDS_EXCHANGE}. This IS the binding key too, and there is
 * deliberately no `chat.nudge.#` constant to reach for: a consumer binds
 * `chatNudgeKey(itsOwn)`. An adapter that bound the wildcard would fill a
 * DURABLE queue with work it cannot do — nudges for a platform it does not
 * speak — and then have to choose between discarding another platform's messages
 * and requeueing them forever. Bind the one key you can answer.
 *
 * **That rests on a constraint, not a guarantee: every `ChatPlatformKind` value
 * must be a single word containing no dot.** A topic routing key is
 * dot-delimited, so a value like `ms.teams` would silently turn one key into two
 * words and stop matching the binding a consumer wrote — a platform that is
 * simply never nudged, with nothing logged anywhere. Spell such a platform
 * `msteams` (or `ms-teams`) in the enum; the adapter can call itself whatever it
 * likes.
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
 * that did not land is a second DM, not a lost one.
 * {@link ChatNudgeData.collapseTag}, where the notice carried a collapse key, is
 * the sender saying "this is the same notification" (Pendi's inbox already
 * dedupes on the key it stands for), so it is what an adapter should hold a
 * short suppression window against rather than inventing a dedupe of its own.
 */
export const chatNudgeQueue = (platform: ChatPlatformKind): string =>
  `pendi.commands.chat-nudge.${platform}`;

/**
 * How long a nudge is worth delivering — ten minutes, as `messageTtl` on the
 * queue above.
 *
 * A nudge is time-bound by nature: the tightest thing one ever says is "your
 * block starts in ten minutes", and delivered late that is not a stale message
 * but a WRONG one, arriving after the moment it was warning about. Ten minutes
 * is the largest window that still cannot outlive the shortest notice it
 * carries, and it comfortably covers what actually goes wrong — a rolling
 * restart, a deploy, a crash-loop backoff, a brief broker blip.
 *
 * It is also the retention answer. The queue holds a person's notification copy
 * — a friend's name, a show they watch, a project they are on — and an adapter
 * switched off for a week would otherwise leave that accumulating on disk as a
 * readable log of somebody's week. A TTL this short bounds the queue to ten
 * minutes of nudges, which is why no `maxLength` or `expires` is set beside it:
 * a second knob whose value disagreed with this one would buy nothing and add a
 * redeclaration failure.
 *
 * Nothing is lost when it lapses. The inbox row was written before the publish,
 * and every device push already went.
 *
 * **Changing this value is not free.** RabbitMQ refuses to redeclare an existing
 * durable queue with different arguments (`PRECONDITION_FAILED`), so a deployment
 * whose queue already exists must delete it before the new TTL applies.
 */
export const CHAT_NUDGE_TTL_MS = 600_000;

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
 * What a nudge is ABOUT — a deliberately narrower bag than the
 * `PushNotificationData` a device push carries.
 *
 * A device push goes to hardware the person signed into; this goes across a
 * broker and into a third party's servers, so it carries the minimum that lets
 * an adapter render and route, and nothing that identifies a Pendi account or
 * joins two nudges back to one.
 *
 * DROPPED, and why each: `actorId` IS a Pendi user id (`messages.service.ts`
 * sets it to the sender, `stories.service.ts` to the author). `conversationId`,
 * `circleId`, `storyId` and `projectId` are join keys — two linked people in one
 * two-party conversation each get a nudge naming it, and a reader holding both
 * learns which chat identity is which Pendi account without any id being spelled
 * out. None of it is missed: the readable name is already in the notice's title.
 *
 * KEPT: `kind` and `entityId` are what an adapter renders and routes on
 * (`entityId` is an entity's id at every site that sets one — a block, a
 * hangout, a meetup, a comparison, a reminder — never a person's), `date` scopes
 * a day, and {@link ChatNudgeData.collapseTag} replaces `collapseKey`.
 *
 * Two nudges about one thing still correlate, by `entityId` or by
 * `collapseTag` — that is inherent to deep-linking and to dedupe, and it is a
 * far smaller fact than an identifier.
 */
export interface ChatNudgeData {
  kind: PushNotificationData["kind"];
  /** The thing the notice is about, so a tap lands on it. ABSENT = the sender
   *  set none; the adapter falls back to that kind's list surface. */
  entityId?: string;
  /** Local date (YYYY-MM-DD) a day-scoped notice belongs to. ABSENT = the notice
   *  is not day-scoped. */
  date?: string;
  /**
   * An opaque, stable stand-in for the notice's `collapseKey`: equal tags mean
   * "the same notification", which is the only thing any consumer ever asks of
   * a collapse key.
   *
   * A DIGEST rather than the key itself, because collapse keys are built from
   * the very ids this shape exists to withhold — `messages.service.ts` uses the
   * raw conversation id, and one comparison key interpolates an `actorId`. The
   * narrowing above would have been theatre with the key beside it.
   *
   * ABSENT = the sender set no collapse key, so nothing about this notice is
   * repeatable and an adapter should not invent a dedupe of its own.
   */
  collapseTag?: string;
}

/**
 * The ONLY correct way to build a {@link ChatNudgeData}, from either a push
 * payload or a bag that is already narrow.
 *
 * Not a convenience — a boundary, and the reason the narrowing is real. Types
 * alone cannot defend `ChatNudgeData`: `PushNotificationData` has every field it
 * names, so `const d: ChatNudgeData = payload.data` type-checks and then puts
 * `actorId` on the wire at runtime. Excess-property checking fires only on
 * object literals, which is precisely the assignment nobody writes. So this is
 * an allowlist that COPIES, exactly as `flattenData` is on the device side.
 *
 * It is total on purpose — one function for both doors, applied again by
 * `CommandsPublisher` on the way out — so there is no shape of input that
 * produces a leak, and no caller who has to remember which door they came
 * through. A `collapseKey` found on the way past is converted rather than
 * dropped, so passing a raw push bag loses no dedupe and still spills nothing.
 */
export function toChatNudgeData(
  data: PushNotificationData | ChatNudgeData,
): ChatNudgeData {
  const raw = data as Partial<PushNotificationData & ChatNudgeData>;
  const out: ChatNudgeData = { kind: data.kind };
  if (raw.entityId) out.entityId = raw.entityId;
  if (raw.date) out.date = raw.date;
  const tag =
    raw.collapseTag ?? (raw.collapseKey && collapseTag(raw.collapseKey));
  if (tag) out.collapseTag = tag;
  return out;
}

/**
 * A collapse key reduced to something that still compares equal but no longer
 * spells an identifier out.
 *
 * **What this is actually for.** It stops the narrowing next door from being
 * undone by the field beside it. Removing `actorId` and `conversationId` from
 * `data` accomplishes nothing while `collapseKey` travels verbatim, because
 * `messages.service.ts` sets that key to the raw conversation id and the
 * comparison features interpolate an `actorId` into their "joined" keys — both
 * the tracker one and the media one, which is the shape to expect from the next
 * such feature too — so the ids would simply have moved one field over. A digest
 * is what makes the removal real.
 *
 * **It is NOT confidentiality against someone reading the broker, and it must
 * not be sold as such.** A digest of a known input can be confirmed by anyone
 * holding a candidate: hash it, compare. Entropy does not help — confirmation is
 * the realistic attack, not guessing — so a HMAC under a server-side pepper is
 * the construction that would defeat it, and it is deployable here, since only
 * this side ever computes a tag and no consumer verifies one.
 *
 * It is not bought, because it would be a lock fitted beside an open window. The
 * tag rides in the same message as `title` and `body`, in plaintext, which say
 * far more than a confirmed hash does: whoever can read the queue can already
 * read "Sam sent you a message". The queue is trusted infrastructure inside the
 * deployment, firewalled like the service routes (docs/BOT.md), and holds ten
 * minutes of messages. A pepper would raise the cost of learning something
 * strictly less revealing than the sentence printed next to it, in exchange for
 * a secret to configure, rotate, and get wrong.
 *
 * If a nudge ever stops carrying its own copy, revisit this in the same change.
 *
 * Truncated to 16 hex characters: a collision would merely suppress one
 * duplicate DM, and at 64 bits it will not happen.
 */
function collapseTag(collapseKey: string): string {
  return createHash("sha256").update(collapseKey).digest("hex").slice(0, 16);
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
 * **No Pendi user id, and the payload is narrowed to keep that true.** A bot is
 * addressed by platform identity and is never told who that is on our side
 * (docs/BOT.md § "Service auth: the secret, and how little it buys"); a durable
 * queue full of `{ userId, title, body }` would hand the adapter — and anyone who
 * can read the broker — precisely the identity-to-person mapping the lookup
 * route refuses to serve. Resolving a user to their linked identities is Pendi's
 * half of the job and happens before the publish.
 *
 * Saying so was not enough. The push payload carries `actorId` — a Pendi user id
 * — and the ids that join two nudges into that same mapping, so `data` is
 * {@link ChatNudgeData} and is built ONLY by {@link toChatNudgeData}. A field
 * added to `PushNotificationData` therefore reaches this wire when somebody
 * decides it should, and not by default.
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
   *  `kind` to choose a rendering and `entityId` to address it. Build it with
   *  {@link toChatNudgeData} — never by assigning a `PushNotificationData`,
   *  which type-checks and leaks. */
  data: ChatNudgeData;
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
