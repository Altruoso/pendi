// The people layer: public users, friend edges and the window two of them are
// both free in, and the blocking and reporting that ends a connection.

import { z } from "zod";
import { ClockTime } from "./core.js";

// ── Social: friends and the free time they share ─────────────────────────────

export const PublicUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  /** Whether this user has an avatar image to fetch (gates Avatar.Image). */
  hasAvatar: z.boolean().optional(),
  /**
   * A hard-deleted account whose content (e.g. circle messages) is retained.
   * Rendered as a generic "Deleted user" tombstone rather than a live profile.
   */
  deleted: z.boolean().optional(),
});
export type PublicUser = z.infer<typeof PublicUser>;

/** A friendship from MY perspective (other person + direction + sharing). */
export const FriendEdge = z.object({
  user: PublicUser,
  status: z.enum(["pending-in", "pending-out", "accepted"]),
  /** I share my free/busy with them. */
  iShare: z.boolean(),
  /** They share their free/busy with me. */
  theyShare: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type FriendEdge = z.infer<typeof FriendEdge>;

/** A window where both of us are free (free/busy only — never block titles).
 *  Declared here, beside the friend edge it describes; the circle-wide
 *  equivalent is `CircleFreeWindow` in availability.ts. */
export const MutualFreeWindow = z.object({
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
});
export type MutualFreeWindow = z.infer<typeof MutualFreeWindow>;

// ── Moderation: blocking & reporting ─────────────────────────────────────────
// Pendi serves a teen audience; per the Play content-rating declarations users
// can block others and report users/content, and staff moderate via the admin
// console.

/** What a report is about. */
export const ReportTargetKind = z.enum(["message", "user", "circle"]);
export type ReportTargetKind = z.infer<typeof ReportTargetKind>;

/** Why something is being reported (maps to a fixed, auditable taxonomy). */
export const ReportReason = z.enum([
  "spam",
  "harassment",
  "hate",
  "sexual",
  "violence",
  "self_harm",
  "personal_info",
  "other",
]);
export type ReportReason = z.infer<typeof ReportReason>;

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  spam: "Spam or scam",
  harassment: "Harassment or bullying",
  hate: "Hate speech",
  sexual: "Sexual or explicit content",
  violence: "Violence or threats",
  self_harm: "Self-harm",
  personal_info: "Sharing personal information",
  other: "Something else",
};

/** Create a report (user-facing). `conversation` carries context for messages. */
export const CreateReportRequest = z.object({
  kind: ReportTargetKind,
  targetId: z.string().min(1),
  conversation: z.string().optional(),
  reason: ReportReason,
  note: z.string().max(1000).optional(),
});
export type CreateReportRequest = z.infer<typeof CreateReportRequest>;

/** Moderation lifecycle of a report (admin-driven). */
export const ReportStatus = z.enum([
  "open",
  "reviewing",
  "resolved",
  "dismissed",
]);
export type ReportStatus = z.infer<typeof ReportStatus>;

/** The list of accounts the current user has blocked. */
export const BlockedUser = z.object({
  user: PublicUser,
  createdAt: z.string(),
});
export type BlockedUser = z.infer<typeof BlockedUser>;
