// Conversations and the messages in them: the id grammar, reactions, and the
// entities a thread renders.

import { z } from "zod";
import {
  MAX_ATTACHMENTS,
  MAX_REPLIES,
  MessageEmbed,
  MessageMedia,
  MessageReply,
  SendAttachment,
} from "./message-media.js";
import { PublicUser } from "./social.js";

// ── Messaging: conversations & messages (friend DMs + circle threads) ────────

/**
 * A conversation id is DERIVED, never stored: `dm:<lowUserId>:<highUserId>`
 * for a 1:1 (the sorted pair, so both sides compute the same id) or
 * `circle:<circleId>` for a group thread. The AI assistant is the pseudo-id
 * `ai:pendi`, which is NOT a real message thread — it keeps the dedicated
 * `/chat` endpoints and the `chat_message` table. This mirrors the existing
 * composite-natural-id style (friendship / circle_member) so unfriending or
 * leaving a circle needs no conversation cleanup.
 */
export const AI_CONVERSATION_ID = "ai:pendi";
export const dmConversationId = (a: string, b: string): string =>
  `dm:${[a, b].sort().join(":")}`;
export const circleConversationId = (circleId: string): string =>
  `circle:${circleId}`;

export type ConversationRef =
  | { kind: "dm"; otherUserId: string }
  | { kind: "circle"; circleId: string }
  | { kind: "ai" };

/**
 * Parse a conversation id back to its referent. Pass `selfId` to resolve the
 * "other" side of a DM; the caller MUST still verify participation (e.g. by
 * recomputing `dmConversationId(selfId, otherUserId)` and comparing) — a bad
 * `selfId` that isn't in the pair falls back to the second member.
 */
export function parseConversationId(
  id: string,
  selfId?: string,
): ConversationRef {
  if (id === AI_CONVERSATION_ID) return { kind: "ai" };
  if (id.startsWith("circle:"))
    return { kind: "circle", circleId: id.slice(7) };
  if (id.startsWith("dm:")) {
    const [a, b] = id.slice(3).split(":");
    const otherUserId = selfId && b === selfId ? a : b;
    return { kind: "dm", otherUserId };
  }
  throw new Error(`Unrecognized conversation id: ${id}`);
}

// ── Reactions ────────────────────────────────────────────────────────────────
// A reaction is either a native `unicode` glyph or a `custom` library
// emoji/sticker (referenced by its `:shortcode:`, with a resolved `imageUrl`).
// Per message we send a grouped summary — one row per distinct value — so the
// bubble can render `[👍 3] [:partyblob: 1]` and tint the viewer's own.

export const ReactionKind = z.enum(["unicode", "custom"]);
export type ReactionKind = z.infer<typeof ReactionKind>;

/** Max distinct characters a reaction `value` may hold (a unicode emoji or a shortcode). */
export const REACTION_VALUE_MAX = 64;

/** A grouped reaction on a message (one entry per distinct value). */
export const ReactionSummary = z.object({
  /** Unicode glyph(s) for `unicode`; the `:shortcode:` for `custom`. */
  value: z.string().max(REACTION_VALUE_MAX),
  kind: ReactionKind,
  count: z.number().int().nonnegative(),
  /** Whether the requesting viewer is among the reactors. */
  me: z.boolean(),
  /** Resolved image for a `custom` emoji/sticker (absent for `unicode`). */
  imageUrl: z.url().optional(),
});
export type ReactionSummary = z.infer<typeof ReactionSummary>;

/** A single human/circle message. `clientMsgId` is the client's idempotency key. */
export const Message = z.object({
  id: z.string(),
  conversationId: z.string(),
  scope: z.enum(["dm", "circle"]),
  sender: PublicUser,
  // May be empty for an attachment-only message; capped otherwise. A message
  // always has text OR an attachment — enforced on the send request, not here.
  text: z.string().max(4000),
  /** Attachments (Klipy picks + user uploads), with resolved urls. */
  attachments: z.array(MessageMedia).default([]),
  /** Snapshots of the message(s) this one replies to, frozen at send. */
  replyTos: z.array(MessageReply).default([]),
  /** Resolved link previews (OG cards + video iframes), filled async. */
  embeds: z.array(MessageEmbed).default([]),
  /** Grouped emoji/sticker reactions on this message, with the viewer's own flagged. */
  reactions: z.array(ReactionSummary).default([]),
  /** Set once the message has been edited. */
  editedAt: z.iso.datetime().optional(),
  /** Soft-delete tombstone — when true, text/attachments/embeds are masked. */
  deleted: z.boolean().optional(),
  deletedAt: z.iso.datetime().optional(),
  deletedBy: z.string().optional(),
  clientMsgId: z.string().optional(),
  createdAt: z.iso.datetime(),
});
export type Message = z.infer<typeof Message>;

/** A page of thread history, oldest→newest, with a cursor flag. */
export const MessagePage = z.object({
  messages: z.array(Message),
  hasMore: z.boolean(),
});
export type MessagePage = z.infer<typeof MessagePage>;

/** One row in the unified chat list — the AI, a friend DM, or a circle. */
export const ConversationSummary = z.object({
  conversationId: z.string(),
  kind: z.enum(["dm", "circle", "ai"]),
  title: z.string(),
  /** Circle emoji / color, when kind === "circle". */
  emoji: z.string().optional(),
  color: z.string().optional(),
  /** A presigned GET URL for the circle's uploaded photo, when kind === "circle"
   *  and one is set. Falls back to emoji/color when absent. */
  iconUrl: z.string().optional(),
  /** The other person, when kind === "dm". */
  peer: PublicUser.optional(),
  /** The circle id, when kind === "circle" (for routing to its thread/info). */
  circleId: z.string().optional(),
  lastPreview: z.string().default(""),
  lastSenderId: z.string().optional(),
  lastActivityAt: z.iso.datetime().optional(),
  unread: z.number().int().min(0).default(0),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

export const SendMessageRequest = z
  .object({
    // Trim first so whitespace-only captions collapse to empty; stored text has
    // no padding. Optional because an attachment-only message is allowed — the
    // refine below requires text OR at least one attachment.
    text: z.string().trim().max(4000).optional(),
    /** Klipy picks and/or user uploads (max MAX_ATTACHMENTS). */
    attachments: z.array(SendAttachment).max(MAX_ATTACHMENTS).optional(),
    /** Record ids of the messages being replied to, same conversation (max MAX_REPLIES). */
    replyToIds: z.array(z.string().max(256)).max(MAX_REPLIES).optional(),
    /** Optional idempotency key echoed back so the optimistic bubble reconciles. */
    clientMsgId: z.string().max(64).optional(),
  })
  .refine(
    (d) => (d.text?.length ?? 0) > 0 || (d.attachments?.length ?? 0) > 0,
    {
      message: "A message needs text or an attachment",
    },
  );
export type SendMessageRequest = z.infer<typeof SendMessageRequest>;

/** Edit a message's text in place (author only). Attachments are immutable. */
export const EditMessageRequest = z.object({
  text: z.string().trim().max(4000).optional(),
});
export type EditMessageRequest = z.infer<typeof EditMessageRequest>;

/**
 * Add (toggle on) a reaction to a message. For a `custom` reaction, `value` is
 * the emoji/sticker shortcode; the server resolves and re-signs its image from
 * the reactor's library (never trusting a client-supplied url), so the image is
 * authentic, host-controlled, and never expires.
 */
export const AddReactionRequest = z.object({
  value: z.string().trim().min(1).max(REACTION_VALUE_MAX),
  kind: ReactionKind,
});
export type AddReactionRequest = z.infer<typeof AddReactionRequest>;

/** Remove the viewer's own reaction matching `value` from a message. */
export const RemoveReactionRequest = z.object({
  value: z.string().trim().min(1).max(REACTION_VALUE_MAX),
});
export type RemoveReactionRequest = z.infer<typeof RemoveReactionRequest>;
