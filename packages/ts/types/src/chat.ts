// Chat with Pendi: the cards it proposes, the events it streams, and the
// realtime envelope they arrive in.

import { z } from "zod";
import { MediaKind, MediaSearchResult } from "./media-catalog.js";

// ── Chat with Pendi (schedule-adjusting assistant) ───────────────────────────

/** The Life anchor a chat card (and its live-refresh signal) belongs to.
 *  See docs/MESSAGING.md §"Anchors" for how the set grew. */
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
  // Day-plan timeline block, a project + its steps, settings (focus style,
  // one-off wake time), and the user's own Life → Me surface (about-you fields,
  // essentials, Pendi's read on you).
  "block",
  "project",
  "settings",
  "profile",
  // A named metric and its series, and the live pomodoro. Both are anchors in
  // their own right rather than borrowings: a tracker log filed under `rhythm`
  // would offer an "Edit in form" button that opens the rhythm editor and
  // matches on LABEL, so it lands on somebody's unrelated rhythm or nowhere at
  // all, and a timer filed under `settings` refreshes the settings pane while
  // the timer it changed sits somewhere else. See docs/BOT.md.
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
 * A structured card attached to a tool result, rendered by the chat UI as a
 * rich confirmation (poster art, filled-out form rows). UI-only: the model
 * never sees cards — its view stays ToolOutcome.result.
 */
export const ChatCard = z.discriminatedUnion("kind", [
  // Poster card: a tracked library/media item.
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
  // "Filled-out form" card: an anchor was created or updated.
  z.object({
    kind: z.literal("anchor"),
    anchor: ChatCardAnchor,
    verb: z.enum(["created", "updated"]),
    title: z.string().max(200),
    fields: z.array(ChatCardField).max(12).default([]),
    entityId: z.string().optional(),
  }),
  // Slim confirmation card for removals.
  z.object({
    kind: z.literal("removed"),
    anchor: ChatCardAnchor,
    title: z.string().max(200),
  }),
  // Pre-commit PREVIEW: the filled-out form the tool WILL write, pending
  // Confirm / Edit / Cancel. Nothing is saved until the tool is re-called with
  // confirm:true; `action` drives the confirm label + tone (remove =
  // destructive). See docs/MESSAGING.md §"Preview, then commit".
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
  // Poster-strip PICKER: media search matches as a tappable carousel. Each tile
  // carries the exact track_media call that adds THAT title, committed through
  // the same per-card endpoint. See docs/MESSAGING.md §"Preview, then commit".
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

/** Confirm one previewed change: re-run its exact tool with confirm forced on.
 *  Bound to the caller's own account server-side, so it can only touch their
 *  own data — the same reach the chat itself already has. */
export const ChatCommitRequest = z.object({
  tool: z.string().min(1).max(80),
  input: z.record(z.string(), z.unknown()),
});
export type ChatCommitRequest = z.infer<typeof ChatCommitRequest>;

/** The committed outcome: a one-line summary, the "it's done" card, and whether
 *  the day plan moved (so the UI can nudge Today). */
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
  /** The raw provider message sequence this turn appended (assistant blocks
   *  incl. tool_use, tool_result user messages), replayed verbatim for recent
   *  turns so the model's history SHOWS real tool calling instead of prose
   *  claims. Server-internal — stripped from /chat/history responses. */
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
  // Mid-turn client delegation: run a keyless media lookup on the user's own IP
  // and post the results to `POST /chat/lookup`. Sent only when the request
  // announced `lookups: true`; a turn never stalls waiting for an answer.
  // See docs/MESSAGING.md §"The lookup trust boundary".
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
 * One media hit as the lookup CALLBACK accepts it — the strict trust boundary
 * for browser-supplied data. Stricter than `MediaSearchResult`: every string
 * bounded, art/links https-only, numbers finite and plausible, because these
 * rows reach the model's context, the picker card, and — via a tile tap —
 * `track_media`, whose `url` renders as a clickable link. The server REJECTS
 * violations rather than trimming them; shape rows with
 * {@link toChatLookupResults} first. See docs/MESSAGING.md §"The lookup trust
 * boundary".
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

/** The client's answer to a `lookup` stream event: what the browser-side
 *  keyless `searchMedia` returned, in the bounded callback shape. Scoped to
 *  the caller's own in-flight turn (unguessable id, owner-checked, one-shot). */
export const ChatLookupResult = z.object({
  id: z.string().min(8).max(64),
  results: z.array(ChatLookupMedia).max(40),
  /** Which keyless providers answered — merged into the response's provider
   *  list so "no provider answered" stays truthful. */
  providers: z.array(z.string().min(1).max(20)).max(8).default([]),
});
export type ChatLookupResult = z.infer<typeof ChatLookupResult>;

/** Shape real provider hits into the bounded callback form: drop nulls,
 *  non-https art/links, off-range numbers, and oversize strings, so an honest
 *  client always passes the server's strict {@link ChatLookupResult} parse. */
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
  /** A circle's members / invites / hangouts / sharing changed — refetch it. */
  z.object({ type: z.literal("circle.changed"), circleId: z.string() }),
  /** A circle you were in was deleted, or you left / were removed — drop it. */
  z.object({ type: z.literal("circle.removed"), circleId: z.string() }),
  /** Your incoming invites changed — refetch them. */
  z.object({ type: z.literal("invites.changed") }),
  /** Your friends / connections changed — refetch them. */
  z.object({ type: z.literal("friends.changed") }),
  /** Your 1:1 meetups changed — refetch them. */
  z.object({ type: z.literal("meetups.changed") }),
  /** A new message landed in a conversation whose audience includes you. The
   *  one enriched event: sender + preview let the conversation list patch in
   *  place, but an OPEN thread still refetches its tail for authoritative
   *  ordering. Senders get their own echo (multi-device) — dedup by
   *  `clientMsgId`. */
  z.object({
    type: z.literal("message.created"),
    conversationId: z.string(),
    senderId: z.string(),
    clientMsgId: z.string().optional(),
    preview: z.string(),
    createdAt: z.iso.datetime(),
  }),
  /** A message was edited, soft-deleted, or had its embeds resolved — refetch
   *  that one message (masked if deleted) and patch the thread by id. */
  z.object({
    type: z.literal("message.updated"),
    conversationId: z.string(),
    messageId: z.string(),
  }),
  /** A message's reactions changed — refetch that one message. The actor keeps
   *  its own optimistic toggle and ignores its own echo. */
  z.object({
    type: z.literal("message.reaction"),
    conversationId: z.string(),
    messageId: z.string(),
  }),
  /** A connection whose story you're allowed to see posted one — refetch the
   *  rings. */
  z.object({ type: z.literal("story.created"), authorId: z.string() }),
  /** `userId`'s availability *content* moved — open-hours windows or the day
   *  schedule behind mutual free time. Sent to everyone who can see them, and
   *  distinct from `friends.changed` / `circle.changed`, which signal
   *  relationship / sharing changes. */
  z.object({ type: z.literal("availability.changed"), userId: z.string() }),
  /** A group project's members / settings / steps changed — refetch it. */
  z.object({ type: z.literal("project.changed"), projectId: z.string() }),
  /** A group project's step changed hands or state (assigned, logged, done).
   *  `assigneeId` lets the assignee's client surface a gentle "this one's
   *  yours now". */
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
   * A MEDIA comparison the user takes part in moved: membership, settings, or a
   * member marking progress on the title bound to it.
   *
   * Its own event rather than a second publisher of `comparison.changed`,
   * because that event's `comparisonId` addresses `tracker_comparison`. One
   * event carrying ids from two tables would hand every client an id it cannot
   * tell apart, and the refetch it triggers would go to the wrong endpoint —
   * silently, since a miss looks like a comparison that was deleted.
   *
   * Coarse like its neighbour, and deliberately ONE event for membership and
   * progress alike: splitting them would leak WHICH member just watched an
   * episode to everyone on the stream.
   *
   * **Live on both ends**, like `comparison.changed` directly above.
   * `MediaComparisonFanoutService` emits it on every membership change, and on
   * the two app write paths that move where a member stands: an episode marked,
   * and the copy untracked, which moves that member's position to nowhere. The
   * read that resolves that second audience is
   * `MediaComparisonMemberRepository.listByMedia`, which the fan-out now calls
   * in production. The receiving end is `media-comparisons.svelte.ts`, which
   * calls `onLive('media.comparison.changed')` and refetches the single
   * comparison the id names.
   *
   * Two PUBLISH-side gaps remain, and each is easy to mistake for done: the
   * `mark_watched` chat tool writes through the repository and never passes the
   * controller that announces, and the lazy episode-count heal stamps
   * `completedAt` and announces nothing. Both are named in docs/MESSAGING.md.
   * Neither is a hole in this variant's delivery — a cue that IS published
   * arrives — so a client may rely on it and refetch.
   */
  z.object({
    type: z.literal("media.comparison.changed"),
    comparisonId: z.string(),
  }),
  /** The signed-in user's LIVE focus timer moved: started, paused, resumed,
   *  re-pointed or stopped — from another device, or from a chat platform.
   *  Payload-less on purpose, and doubly so here: a timer's meaning is derived
   *  from the stored row and one clock, so a client that patched from an event
   *  would be counting on its own again. Refetch `GET /focus/live`. */
  z.object({ type: z.literal("focus.changed") }),
  /** The user's linked chat-platform accounts changed — a new link approved, or
   *  one revoked (possibly by an approval that MOVED it to another account).
   *  Payload-less: refetch `GET /integrations`. */
  z.object({ type: z.literal("integrations.changed") }),
]);
export type RealtimeEvent = z.infer<typeof RealtimeEvent>;

/**
 * Events the ADMIN dashboard listens for over its own SSE stream, fed by the
 * RabbitMQ event bus (`realtime.admin.*`). Like {@link RealtimeEvent} these are
 * coarse refresh cues, never trusted data. Optional ids are hints for future
 * targeted patching, safe to ignore.
 */
export const AdminEvent = z.discriminatedUnion("type", [
  /** SSE handshake frame — sent once when the stream opens. */
  z.object({ type: z.literal("ready") }),
  /** A subscription / entitlement changed (charge, refund, comp, grace, …). */
  z.object({
    type: z.literal("billing.changed"),
    userId: z.string().optional(),
  }),
  /** An access code was redeemed (its redemption count moved). */
  z.object({
    type: z.literal("code.redeemed"),
    code: z.string().optional(),
    userId: z.string().optional(),
  }),
  /** A new user signed up. */
  z.object({ type: z.literal("user.created"), userId: z.string().optional() }),
  /** A moderation report was filed or its status changed. */
  z.object({ type: z.literal("moderation.changed") }),
  /**
   * An operator-attention billing signal — a state no automated path resolves,
   * one `kind` per condition: `store_transfer` (a store sub moved between
   * accounts), `duplicate_billing` (two billing methods active at once),
   * `refund_failed` (the provider refused it), `store_sub_blocked` (an
   * abuse-blocked user whose store sub keeps billing), `store_sub_remains` (an
   * admin web-cancel left a live store sub behind), `store_sub_kept_revoked` (a
   * live store event dropped by sticky revocation — the store may still be
   * charging a revoked user), `orphaned_revocation` (a refund/dispute whose
   * user could not be resolved: money moved, no entitlement revoked), and
   * `store_unmapped_sub` (a LIVE store sub granting NO entitlement — a
   * dashboard misconfig). A refresh cue like every AdminEvent, not data.
   */
  z.object({
    type: z.literal("billing.alert"),
    kind: z.enum([
      "store_transfer",
      "duplicate_billing",
      "refund_failed",
      "store_sub_blocked",
      "store_sub_remains",
      "store_sub_kept_revoked",
      "orphaned_revocation",
      "store_unmapped_sub",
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
