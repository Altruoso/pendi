// Circles: membership and invites, and the hangouts a circle plans
// together.

import { z } from "zod";
import { ClockTime, Weekday } from "./core.js";
import { PublicUser } from "./social.js";

export const CircleRole = z.enum(["owner", "member"]);
export type CircleRole = z.infer<typeof CircleRole>;

export const CircleMember = z.object({
  user: PublicUser,
  role: CircleRole,
  /** They share their free/busy with this circle (the open-hours grant) —
   *  worn as a badge on the member list, so who's comparable is visible.
   *  Optional for back-compat with older payloads/local stubs. */
  sharesAvailability: z.boolean().optional(),
});
export type CircleMember = z.infer<typeof CircleMember>;

/** An emailed invite that hasn't been accepted yet (shown greyed in a circle). */
export const PendingInvite = z.object({
  id: z.string(),
  email: z.string(),
  createdAt: z.iso.datetime(),
});
export type PendingInvite = z.infer<typeof PendingInvite>;

/** A circle (shared group) from MY perspective. Members can see each other. */
export const Circle = z.object({
  id: z.string(),
  name: z.string().min(1),
  emoji: z.string().optional(),
  color: z.string().optional(),
  /** A directly-usable presigned GET URL for the uploaded circle photo, when one
   *  is set. Short-lived (refetched with the circle); falls back to emoji/color
   *  when absent. The S3 key itself never leaves the server. */
  iconUrl: z.string().optional(),
  /** My role in this circle. */
  role: CircleRole,
  /** Whether I share my open-hours availability with this circle. */
  shareAvailability: z.boolean(),
  members: z.array(CircleMember),
  pendingInvites: z.array(PendingInvite),
  createdAt: z.iso.datetime(),
});
export type Circle = z.infer<typeof Circle>;

export const CreateCircleRequest = z.object({
  name: z.string().min(1).max(60),
  emoji: z.string().max(8).optional(),
  color: z.string().max(24).optional(),
  inviteEmails: z.array(z.email()).max(50).optional(),
});
export type CreateCircleRequest = z.infer<typeof CreateCircleRequest>;

/** Invite many people at once — fixes "can only invite a single person". */
export const InviteToCircleRequest = z.object({
  emails: z.array(z.email()).min(1).max(50),
});
export type InviteToCircleRequest = z.infer<typeof InviteToCircleRequest>;

export const InviteResultStatus = z.enum([
  "invited", // new/updated invite — emailed (someone not on Pendi yet)
  "requested", // friend-only: a registered user got an in-app friend request
  "already-member", // already in this circle
  "already-pending", // already had a pending invite / friend request here
  "throttled", // invite recorded, email suppressed by the 24h cooldown
  "self", // can't invite yourself
  "already-friend", // friend-only invite to someone you're already friends with
]);
export type InviteResultStatus = z.infer<typeof InviteResultStatus>;

/** Per-email outcome so the UI can report exactly what happened to each address. */
export const InviteResult = z.object({
  email: z.string(),
  status: InviteResultStatus,
});
export type InviteResult = z.infer<typeof InviteResult>;

export const InviteResults = z.object({
  results: z.array(InviteResult),
});
export type InviteResults = z.infer<typeof InviteResults>;

/** An invite waiting on ME — accept or decline whenever. */
export const IncomingInvite = z.object({
  id: z.string(),
  kind: z.enum(["friend", "circle"]),
  from: PublicUser,
  circle: z
    .object({
      id: z.string(),
      name: z.string(),
      emoji: z.string().optional(),
      /** Presigned GET URL for the circle's uploaded photo, when set. */
      iconUrl: z.string().optional(),
    })
    .optional(),
  createdAt: z.iso.datetime(),
});
export type IncomingInvite = z.infer<typeof IncomingInvite>;

export const RsvpStatus = z.enum(["pending", "going", "declined"]);
export type RsvpStatus = z.infer<typeof RsvpStatus>;

/** One-time on a date, or weekly on a set of weekdays (RRULE-friendly). */
export const HangoutRecurrence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), date: z.iso.date() }),
  z.object({
    kind: z.literal("weekly"),
    days: z.array(Weekday).min(1),
    anchorDate: z.iso.date(),
  }),
]);
export type HangoutRecurrence = z.infer<typeof HangoutRecurrence>;

export const HangoutRsvp = z.object({
  user: PublicUser,
  status: RsvpStatus,
});
export type HangoutRsvp = z.infer<typeof HangoutRsvp>;

/** A circle hangout — one-time or recurring — with per-member RSVP. */
export const Hangout = z.object({
  id: z.string(),
  circleId: z.string(),
  title: z.string().min(1),
  organizer: PublicUser,
  startLocal: ClockTime,
  durationMin: z.number().int().min(15).max(720),
  recurrence: HangoutRecurrence,
  /** My RSVP. "going" lands it on my calendar as connection time. */
  myRsvp: RsvpStatus,
  rsvps: z.array(HangoutRsvp),
  createdAt: z.iso.datetime(),
});
export type Hangout = z.infer<typeof Hangout>;

export const CreateHangoutRequest = z.object({
  title: z.string().min(1).max(120),
  startLocal: ClockTime,
  durationMin: z.number().int().min(15).max(720).default(90),
  recurrence: HangoutRecurrence,
});
export type CreateHangoutRequest = z.infer<typeof CreateHangoutRequest>;

export const RsvpRequest = z.object({
  status: z.enum(["going", "declined"]),
});
export type RsvpRequest = z.infer<typeof RsvpRequest>;
