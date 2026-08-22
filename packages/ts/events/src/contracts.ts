import { createHash } from "node:crypto";
import type {
  AdminEvent,
  ChatPlatformKind,
  PushNotificationData,
  RealtimeEvent,
} from "@pendi/types";

/**
 * The cross-process event-bus contracts, shared by every publisher and consumer
 * so the two never drift — one broker, two patterns. See the package README.
 */

/**
 * Live-UI fan-out. A topic exchange whose consumers each bind a TRANSIENT,
 * per-instance queue — so every API instance receives every matching event and
 * pushes it to its own SSE sockets. Best-effort by design: a closed browser (or
 * a down instance) simply re-syncs on reconnect, so nothing here is durable.
 */
export const REALTIME_EXCHANGE = "pendi.realtime";

/**
 * Reliable service-to-service work. A topic exchange feeding DURABLE queues with
 * acks — guarantees that survive a consumer restart, carrying messages that
 * survive a broker one.
 *
 * **Its handlers belong to a platform ADAPTER.** Nothing in this repo's APIs
 * consumes this exchange and nothing here should: a durable queue is the wrong
 * shape for a cue the local process could emit to itself.
 */
export const COMMANDS_EXCHANGE = "pendi.commands";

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
 * {@link COMMANDS_EXCHANGE}. **This IS the binding key**, and there is
 * deliberately no `chat.nudge.#` to reach for: an adapter binding the wildcard
 * fills a DURABLE queue with nudges for platforms it cannot speak, and then has
 * to choose between discarding another platform's messages and requeueing them
 * forever. Bind the one key you can answer.
 *
 * **Every `ChatPlatformKind` value must therefore be a single word containing no
 * dot.** A topic key is dot-delimited, so `ms.teams` silently becomes two words
 * and stops matching the binding a consumer wrote — a platform that is simply
 * never nudged, with nothing logged anywhere. Spell it `msteams` in the enum;
 * the adapter may call itself whatever it likes.
 */
export const chatNudgeKey = (platform: ChatPlatformKind): string =>
  `chat.nudge.${platform}`;

/**
 * The durable queue an adapter binds for its own nudges. Named per platform
 * because a durable queue is SHARED across every consumer binding it: two
 * platforms on one name take turns eating each other's DMs.
 *
 * **Durable means AT-LEAST-once, never exactly-once** — a redelivery after an
 * ack that did not land is a second DM, not a lost one. Hold a short suppression
 * window against {@link ChatNudgeData.collapseTag}, which is the sender saying
 * "this is the same notification", rather than inventing a dedupe.
 */
export const chatNudgeQueue = (platform: ChatPlatformKind): string =>
  `pendi.commands.chat-nudge.${platform}`;

/**
 * `messageTtl` on the queue above — the largest window that still cannot outlive
 * the shortest notice a nudge carries ("your block starts in ten minutes",
 * which delivered late is WRONG rather than stale).
 *
 * It is also the retention bound: the queue holds a person's notification copy,
 * so this is what stops an adapter switched off for a week accumulating a
 * readable log of somebody's week. No `maxLength` or `expires` sits beside it —
 * a second knob disagreeing with this one buys nothing and adds a redeclaration
 * failure. Nothing is lost when it lapses: the inbox row was written before the
 * publish and every device push already went.
 *
 * **Changing this value is not free.** RabbitMQ refuses to redeclare an existing
 * durable queue with different arguments (`PRECONDITION_FAILED`), so a
 * deployment whose queue exists must delete it before the new TTL applies.
 */
export const CHAT_NUDGE_TTL_MS = 600_000;

/** Every `realtime.user.*` cue, dotted user ids included (`#` = 0+ words). */
export const REALTIME_USER_BINDING = "realtime.user.#";
/** Every `realtime.admin.*` cue, dotted types included. */
export const REALTIME_ADMIN_BINDING = "realtime.admin.#";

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
 * `PushNotificationData` a device push carries, because this one crosses a
 * broker and lands in a third party's servers. docs/BOT.md § "Nudges" argues it.
 *
 * DROPPED: `actorId`, which IS a Pendi user id, and the join keys
 * `conversationId` / `circleId` / `storyId` / `projectId` — two linked people in
 * one two-party conversation each get a nudge naming it, so a reader holding
 * both learns which chat identity is which Pendi account with no id spelled out.
 *
 * KEPT: `kind` and `entityId`, which an adapter renders and routes on
 * (`entityId` is an ENTITY's id at every site that sets one, never a person's),
 * `date`, and {@link ChatNudgeData.collapseTag} in place of `collapseKey`.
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
   * "the same notification", which is all any consumer asks of one. A DIGEST,
   * because collapse keys are built from the very ids this shape withholds.
   *
   * ABSENT = the sender set no collapse key, so nothing about this notice is
   * repeatable and an adapter must not invent a dedupe of its own.
   */
  collapseTag?: string;
}

/**
 * The ONLY correct way to build a {@link ChatNudgeData}.
 *
 * **Types alone cannot defend that shape**, which is why this is an allowlist
 * that COPIES: `PushNotificationData` has every field `ChatNudgeData` names, so
 * `const d: ChatNudgeData = payload.data` type-checks and puts `actorId` on the
 * wire at runtime — excess-property checking fires only on object literals,
 * which is precisely the assignment nobody writes.
 *
 * Total on purpose, and applied again by `CommandsPublisher` on the way out, so
 * no input shape leaks and no caller has to remember which door they came
 * through. A `collapseKey` met on the way past is converted rather than dropped.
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
 * spells an identifier out — without it the narrowing next door is undone by the
 * field beside it, since collapse keys interpolate the very ids it removes.
 *
 * **It is NOT confidentiality against somebody reading the broker, and must not
 * be sold as such**: a digest of a known input can be confirmed by anyone
 * holding a candidate. A HMAC under a server-side pepper would defeat that and
 * is deliberately not bought — docs/BOT.md § "Nudges" argues why. If a nudge
 * ever stops carrying its own `title` and `body`, revisit that in the same
 * change.
 *
 * Truncated to 16 hex characters: a collision would merely suppress one
 * duplicate DM, and at 64 bits it will not happen.
 */
function collapseTag(collapseKey: string): string {
  return createHash("sha256").update(collapseKey).digest("hex").slice(0, 16);
}

/**
 * Wire shape for one proactive nudge to one chat identity. `title` / `body` /
 * `data` is the same triple every device push sender takes, deliberately: a chat
 * DM is a further audience for a notice Pendi already decided to send, subject
 * to the same categories, preferences, quiet hours and inbox row.
 *
 * **The publisher says what a nudge is ABOUT; the adapter decides what it looks
 * like.** Nothing on this wire may name a component, a label or a button id —
 * the API cannot know what a platform can draw, the two deploy on separate
 * clocks, and one button id minted here makes every future platform inherit one
 * platform's idea of a message.
 *
 * **No Pendi user id, and the payload is narrowed to keep that true.** A bot is
 * addressed by platform identity and is never told who that is on our side; a
 * durable queue of `{ userId, title, body }` would hand anyone who can read the
 * broker the identity-to-person mapping the lookup route refuses to serve. So
 * `data` is {@link ChatNudgeData}, built ONLY by {@link toChatNudgeData} — a
 * field added to `PushNotificationData` reaches this wire when somebody decides
 * it should, and not by default.
 */
export interface ChatNudgeEnvelope {
  /** Matches the routing key's platform, and carried in the payload too so a
   *  consumer never has to parse its own key. */
  platform: ChatPlatformKind;
  /** The platform's OWN id for the account — the same opaque string
   *  `IntegrationLink.platformUserId` stores. */
  platformUserId: string;
  /** Authored by the sender; an adapter renders it and never rewrites it. */
  title: string;
  body: string;
  /** Build it with {@link toChatNudgeData} — never by assigning a
   *  `PushNotificationData`, which type-checks and leaks. */
  data: ChatNudgeData;
}

export const EVENTS_CLIENT = "PENDI_EVENTS_CLIENT";

/**
 * A SECOND client, not a parameter on the first: a `ClientProxy` is configured
 * with exactly ONE exchange, and the two tiers want opposite guarantees.
 * Publishing to both is two clients or it is neither.
 */
export const COMMANDS_CLIENT = "PENDI_COMMANDS_CLIENT";
