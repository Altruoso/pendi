// Chat with Pendi: the cards it proposes, the events it streams, and the
// realtime envelope they arrive in.

import { z } from "zod";
import { MediaKind, MediaSearchResult } from "./media-catalog.js";

/** The Life anchor a chat card (and its live-refresh signal) belongs to.
 *  docs/MESSAGING.md §"Anchors". */
export const ChatCardAnchor = z.enum([
  "commitment",
  "amenity",
  "practice",
  "rhythm",
  "media",
  "pursuit",
  "exam",
  "todo",
  "reminder",
  "quotas",
  "block", // a day-plan timeline block
  "project",
  "settings",
  "profile", // the user's own Life → Me surface
  // Anchors in their own right, not borrowings: the "Edit in form" button an
  // anchor offers opens ITS editor, so a tracker log filed under `rhythm` opens
  // a rhythm editor that matches on label and lands on the wrong row or none.
  "tracker",
  "focus",
]);
export type ChatCardAnchor = z.infer<typeof ChatCardAnchor>;

/** One labeled row of a "filled-out form" card — always preformatted strings. */
export const ChatCardField = z.object({
  label: z.string().max(40),
  value: z.string().max(200),
});
export type ChatCardField = z.infer<typeof ChatCardField>;

/**
 * A structured card attached to a tool result. UI-only — the model never sees
 * one; its view of the turn stays `ToolOutcome.result`.
 */
export const ChatCard = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("media"),
    title: z.string().max(200),
    mediaKind: MediaKind,
    /** Provider CDN art (https only); absent → the UI shows a kind icon. */
    imageUrl: z.url().optional(),
    subtitle: z.string().max(120).optional(),
    /** tracked_media id, for the "Edit" affordance. */
    entityId: z.string().optional(),
  }),
  z.object({
    kind: z.literal("anchor"),
    anchor: ChatCardAnchor,
    verb: z.enum(["created", "updated"]),
    title: z.string().max(200),
    fields: z.array(ChatCardField).max(12).default([]),
    entityId: z.string().optional(),
  }),
  z.object({
    kind: z.literal("removed"),
    anchor: ChatCardAnchor,
    title: z.string().max(200),
  }),
  // The form a tool WILL write. Nothing is saved until it is re-called with
  // confirm:true. docs/MESSAGING.md §"Preview, then commit".
  z.object({
    kind: z.literal("preview"),
    anchor: ChatCardAnchor,
    action: z.enum(["create", "update", "remove"]),
    title: z.string().max(200),
    fields: z.array(ChatCardField).max(12).default([]),
    /** Provider CDN art (https only) for media previews; absent → kind icon. */
    imageUrl: z.url().optional(),
    /** The exact tool call that commits THIS preview alone — re-issued verbatim
     *  with confirm:true (`POST /chat/commit`), so a turn with several previews
     *  commits one form per click. Absent on legacy cards ("reply yes" path). */
    commit: z
      .object({ tool: z.string(), input: z.record(z.string(), z.unknown()) })
      .optional(),
    /** The user declined. Persisted, so a reopened chat shows it settled
     *  (read-only) instead of re-offering the Confirm/Cancel buttons. */
    dismissed: z.boolean().optional(),
  }),
  // Each tile carries the exact call that adds THAT title, through the same
  // per-card commit endpoint as a preview.
  z.object({
    kind: z.literal("media_picker"),
    items: z
      .array(
        z.object({
          title: z.string().max(200),
          /** "2021 · Anime · AniList" style caption under the poster. */
          subtitle: z.string().max(120).optional(),
          mediaKind: MediaKind,
          /** Provider CDN art (https only); absent → the UI shows a kind icon. */
          imageUrl: z.url().optional(),
          /** The exact tool call that adds THIS title (write flag forced on). */
          commit: z.object({
            tool: z.string(),
            input: z.record(z.string(), z.unknown()),
          }),
          /** Committed. Persisted like a preview's `dismissed`, so a reloaded
           *  chat shows an Added badge instead of re-offering the tile. */
          added: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
]);
export type ChatCard = z.infer<typeof ChatCard>;

/**
 * The caller's own wall clock, so the day a turn writes is the user's day and
 * not the receiving process's. ABSENT on any request that carries it means the
 * caller could not read one, and the receiver falls back to the zone it holds
 * for that user, then to its own clock.
 */
export const ClientClock = z.object({
  /** "YYYY-MM-DD HH:MM" in `timezone`. */
  localTime: z.string().max(40),
  /** The weekday spelled out ("Monday") — for the prompt, never parsed. */
  weekday: z.string().max(20),
  /** IANA zone id. */
  timezone: z.string().max(60),
});
export type ClientClock = z.infer<typeof ClientClock>;

/** This process's own reading of {@link ClientClock} — the user's clock only
 *  when the caller runs where the user is. A server answering for someone
 *  elsewhere must resolve their zone instead of calling this. */
export function processClock(now: Date = new Date()): ClientClock {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    localTime: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    weekday: now.toLocaleDateString("en", { weekday: "long" }),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** Confirm one previewed change: re-run its exact tool with confirm forced on.
 *  Bound to the caller's own account server-side, so it can only touch their
 *  own data — the same reach the chat itself already has. */
export const ChatCommitRequest = z.object({
  tool: z.string().min(1).max(80),
  input: z.record(z.string(), z.unknown()),
});
export type ChatCommitRequest = z.infer<typeof ChatCommitRequest>;

/**
 * The BODY of `POST /chat/commit`: the frozen call plus whatever the caller
 * knows about its own clock.
 *
 * The clock is deliberately NOT part of {@link ChatCommitRequest}: that shape
 * is the frozen call a preview card stores, compared by value when the commit
 * arrives, so it carries only what identifies the call. ABSENT `client` leaves
 * the receiver on whatever clock it already has.
 */
export const ChatCommitBody = ChatCommitRequest.extend({
  client: ClientClock.optional(),
});
export type ChatCommitBody = z.infer<typeof ChatCommitBody>;

export const ChatCommitResult = z.object({
  summary: z.string(),
  card: ChatCard.optional(),
  planUpdated: z.boolean().default(false),
});
export type ChatCommitResult = z.infer<typeof ChatCommitResult>;

export const ChatToolUse = z.object({
  name: z.string(),
  /** One human line for the activity chip ("Moved Reading to 21:00"). */
  summary: z.string(),
  /** Rich card for the chat UI; absent → the plain chip renders. */
  card: ChatCard.optional(),
});
export type ChatToolUse = z.infer<typeof ChatToolUse>;

export const ChatMessage = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  tools: z.array(ChatToolUse).default([]),
  /** The raw provider message sequence this turn appended, replayed verbatim so
   *  the model's history SHOWS real tool calling instead of prose claiming it.
   *  Server-internal — stripped from `/chat/history` responses. */
  raw: z.array(z.unknown()).optional(),
  createdAt: z.iso.datetime(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** SSE events streamed by POST /chat. */
export const ChatStreamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), delta: z.string() }),
  z.object({ type: z.literal("tool_start"), name: z.string() }),
  z.object({
    type: z.literal("tool_result"),
    name: z.string(),
    summary: z.string(),
    card: ChatCard.optional(),
  }),
  z.object({
    type: z.literal("plan_updated"),
    dates: z.array(z.iso.date()),
  }),
  // Asks the client to run a keyless media lookup on the user's own IP and post
  // the results to `POST /chat/lookup`. Sent only when the request announced
  // `lookups: true`, and a turn never stalls waiting for an answer.
  // docs/MESSAGING.md §"The lookup trust boundary".
  z.object({
    type: z.literal("lookup"),
    id: z.string(),
    query: z.string(),
    kind: MediaKind.optional(),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
  z.object({ type: z.literal("done") }),
]);
export type ChatStreamEvent = z.infer<typeof ChatStreamEvent>;

/**
 * One media hit as the lookup CALLBACK accepts it — the trust boundary for
 * browser-supplied data, and deliberately stricter than `MediaSearchResult`,
 * because these rows reach the model's context and a tile tap turns `url` into
 * a clickable link. The server REJECTS violations rather than trimming them, so
 * shape rows with {@link toChatLookupResults} first. docs/MESSAGING.md §"The
 * lookup trust boundary".
 */
export const ChatLookupMedia = z.object({
  provider: z.string().min(1).max(24),
  externalId: z.string().min(1).max(64),
  kind: MediaKind,
  title: z.string().min(1).max(200),
  imageUrl: z.string().startsWith("https://").max(500).optional(),
  year: z.number().int().min(1000).max(3000).optional(),
  url: z.string().startsWith("https://").max(500).optional(),
  subtitle: z.string().max(200).optional(),
  meta: z
    .object({
      hltbMainHours: z.number().finite().min(0).max(10_000).optional(),
      hltbMainExtraHours: z.number().finite().min(0).max(10_000).optional(),
      hltbCompletionistHours: z.number().finite().min(0).max(10_000).optional(),
      episodes: z.number().int().min(0).max(100_000).optional(),
      runtimeMin: z.number().int().min(0).max(100_000).optional(),
    })
    .optional(),
});
export type ChatLookupMedia = z.infer<typeof ChatLookupMedia>;

/** The client's answer to a `lookup` stream event. Scoped to the caller's own
 *  in-flight turn: unguessable id, owner-checked, one-shot. */
export const ChatLookupResult = z.object({
  id: z.string().min(8).max(64),
  results: z.array(ChatLookupMedia).max(40),
  /** Which keyless providers answered — merged into the response's provider
   *  list so "no provider answered" stays truthful. */
  providers: z.array(z.string().min(1).max(20)).max(8).default([]),
});
export type ChatLookupResult = z.infer<typeof ChatLookupResult>;

/** Shape real provider hits into the bounded callback form, so an honest client
 *  always passes the server's strict {@link ChatLookupResult} parse. */
export function toChatLookupResults(
  results: MediaSearchResult[],
): ChatLookupMedia[] {
  const https = (u?: string | null): string | undefined =>
    u && u.startsWith("https://") && u.length <= 500 ? u : undefined;
  const bounded = (
    n: number | null | undefined,
    max: number,
    integer: boolean,
  ): number | undefined =>
    typeof n === "number" &&
    Number.isFinite(n) &&
    n >= 0 &&
    n <= max &&
    (!integer || Number.isInteger(n))
      ? n
      : undefined;
  return results.slice(0, 40).flatMap((r) => {
    const title = r.title?.trim().slice(0, 200);
    if (!title || !r.provider || !r.externalId) return [];
    const meta = {
      hltbMainHours: bounded(r.meta?.hltbMainHours, 10_000, false),
      hltbMainExtraHours: bounded(r.meta?.hltbMainExtraHours, 10_000, false),
      hltbCompletionistHours: bounded(
        r.meta?.hltbCompletionistHours,
        10_000,
        false,
      ),
      episodes: bounded(r.meta?.episodes, 100_000, true),
      runtimeMin: bounded(r.meta?.runtimeMin, 100_000, true),
    };
    const metaEntries = Object.fromEntries(
      Object.entries(meta).filter(([, v]) => v !== undefined),
    );
    const imageUrl = https(r.imageUrl);
    const url = https(r.url);
    const year =
      r.year != null &&
      Number.isInteger(r.year) &&
      r.year >= 1000 &&
      r.year <= 3000
        ? r.year
        : undefined;
    const subtitle = r.subtitle?.trim().slice(0, 200);
    return [
      {
        provider: r.provider.slice(0, 24),
        externalId: r.externalId.slice(0, 64),
        kind: r.kind,
        title,
        ...(imageUrl ? { imageUrl } : {}),
        ...(year !== undefined ? { year } : {}),
        ...(url ? { url } : {}),
        ...(subtitle ? { subtitle } : {}),
        ...(Object.keys(metaEntries).length ? { meta: metaEntries } : {}),
      },
    ];
  });
}

/**
 * Aggregate live-updates event (SSE). A single per-user stream carries every
 * event whose audience includes that user. Events are intentionally coarse:
 * the client refetches the relevant slice on receipt rather than patching state
 * in place — `message.created` is the one variant carrying enough to patch.
 * See docs/MESSAGING.md §"Realtime".
 */
export const RealtimeEvent = z.discriminatedUnion("type", [
  /** Sent once when the stream opens (handshake). */
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("circle.changed"), circleId: z.string() }),
  /** The circle was deleted, or the recipient left or was removed. */
  z.object({ type: z.literal("circle.removed"), circleId: z.string() }),
  z.object({ type: z.literal("invites.changed") }),
  z.object({ type: z.literal("friends.changed") }),
  z.object({ type: z.literal("meetups.changed") }),
  /** The one ENRICHED event: sender + preview let a conversation list patch in
   *  place, though an open thread still refetches its tail for authoritative
   *  ordering. A sender gets its own echo, so dedup by `clientMsgId`. */
  z.object({
    type: z.literal("message.created"),
    conversationId: z.string(),
    senderId: z.string(),
    clientMsgId: z.string().optional(),
    preview: z.string(),
    createdAt: z.iso.datetime(),
  }),
  /** Edited, soft-deleted, or embeds resolved. A deleted message refetches
   *  masked rather than disappearing. */
  z.object({
    type: z.literal("message.updated"),
    conversationId: z.string(),
    messageId: z.string(),
  }),
  /** The actor keeps its own optimistic toggle and ignores its own echo. */
  z.object({
    type: z.literal("message.reaction"),
    conversationId: z.string(),
    messageId: z.string(),
  }),
  z.object({ type: z.literal("story.created"), authorId: z.string() }),
  /** The availability CONTENT moved — open hours, or the day behind mutual free
   *  time. Distinct from `friends.changed` / `circle.changed`, which are about
   *  the relationship rather than what it exposes. */
  z.object({ type: z.literal("availability.changed"), userId: z.string() }),
  z.object({ type: z.literal("project.changed"), projectId: z.string() }),
  /** `assigneeId` is carried so the assignee's client can say "this one's yours
   *  now" without a second fetch. */
  z.object({
    type: z.literal("project.step.changed"),
    projectId: z.string(),
    stepId: z.string(),
    assigneeId: z.string().optional(),
  }),
  /** The signed-in user's subscription / entitlement changed. Payload-less on
   *  purpose: the client NEVER trusts a value in the event — it refetches
   *  `GET /subscription` for the authoritative entitlement. */
  z.object({ type: z.literal("subscription.changed") }),
  /** A tracker comparison the user takes part in moved: membership, settings,
   *  or a member logging into the tracker bound to it. Deliberately ONE event
   *  for both — splitting them would leak WHICH member logged to everyone on
   *  the stream. */
  z.object({ type: z.literal("comparison.changed"), comparisonId: z.string() }),
  /**
   * A MEDIA comparison moved: membership, settings, or a member's progress on
   * the title bound to it. Deliberately ONE event for all three, for the same
   * reason as `comparison.changed` above.
   *
   * Its own event rather than a second publisher of `comparison.changed`,
   * because that event's `comparisonId` addresses `tracker_comparison`: one
   * event carrying ids from two tables would send the refetch to the wrong
   * endpoint, silently, since a miss looks like a deleted comparison.
   *
   * Some write paths still do not publish it — docs/MESSAGING.md names them.
   */
  z.object({
    type: z.literal("media.comparison.changed"),
    comparisonId: z.string(),
  }),
  /** Payload-less on purpose, and doubly so here: a timer's meaning is derived
   *  from the stored row and one clock, so a client patching from an event
   *  would be counting on its own again. Refetch `GET /focus/live`. */
  z.object({ type: z.literal("focus.changed") }),
  /** A link was approved or revoked — an approval can MOVE a link to another
   *  account, so a revocation is not always the user's own doing. */
  z.object({ type: z.literal("integrations.changed") }),
]);
export type RealtimeEvent = z.infer<typeof RealtimeEvent>;

/**
 * Events the ADMIN dashboard listens for over its own SSE stream. Like
 * {@link RealtimeEvent} these are coarse refresh cues, never trusted data; the
 * optional ids are hints, safe to ignore.
 */
export const AdminEvent = z.discriminatedUnion("type", [
  /** Sent once when the stream opens. */
  z.object({ type: z.literal("ready") }),
  z.object({
    type: z.literal("billing.changed"),
    userId: z.string().optional(),
  }),
  z.object({
    type: z.literal("code.redeemed"),
    code: z.string().optional(),
    userId: z.string().optional(),
  }),
  z.object({ type: z.literal("user.created"), userId: z.string().optional() }),
  z.object({ type: z.literal("moderation.changed") }),
  /** A state no automated path resolves, so it waits on an operator. */
  z.object({
    type: z.literal("billing.alert"),
    kind: z.enum([
      "store_transfer", // a store sub moved between accounts
      "duplicate_billing", // two billing methods active at once
      "refund_failed", // the provider refused it
      "store_sub_blocked", // an abuse-blocked user whose store sub keeps billing
      "store_sub_remains", // an admin web-cancel left a live store sub behind
      "store_sub_kept_revoked", // sticky revocation dropped a live store event
      "orphaned_revocation", // money moved, but no user resolved to revoke
      "store_unmapped_sub", // a LIVE store sub granting no entitlement
    ]),
    userId: z.string().optional(),
    userIds: z.array(z.string()).optional(),
    message: z.string().optional(),
  }),
]);
export type AdminEvent = z.infer<typeof AdminEvent>;

export const ChatCapabilities = z.object({
  available: z.boolean(),
  model: z.string().optional(),
});
export type ChatCapabilities = z.infer<typeof ChatCapabilities>;
