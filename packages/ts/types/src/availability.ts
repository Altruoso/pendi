// When someone is free: clock windows and the one merge rule, availability
// marks, shared open hours and their grants, meetups, and a suggested plan.
// An overlap shape lives with the relationship it describes: the circle-wide
// `CircleFreeWindow` is here, the pairwise `MutualFreeWindow` in social.ts
// beside the friend edge. See docs/MESSAGING.md §"Availability".

import { z } from "zod";
import { ClockTime, Weekday } from "./core.js";
import { CreateProjectStepInline } from "./projects.js";
import { PublicUser } from "./social.js";

// `ClockTime` is zero-padded 24-hour "HH:MM", so LEXICOGRAPHIC order is
// chronological order and every comparison below is a plain string compare —
// no parsing, no Date, no timezone.

/** A stretch of one calendar day, wall-clock. Half-open: `start` is covered,
 *  `end` is not, so 09:00–12:00 and 12:00–14:00 touch without overlapping. */
export type ClockWindow = { start: string; end: string };

/** Does this window cover at least one minute? Exported because the request
 *  schema and the merge below must agree on the answer. */
export function isOrderedClockWindow(w: ClockWindow): boolean {
  return w.start < w.end;
}

/**
 * A day's free-time windows, sorted and merged so that no two overlap OR TOUCH:
 * 09:00–12:00 plus 12:00–14:00 is one 09:00–14:00, because a seam between two
 * abutting windows is a line the user never drew.
 *
 * TOTAL — a window covering nothing is dropped rather than throwing, so a caller
 * cannot persist a backwards window. ONE implementation on purpose, run by both
 * the server and the graph (docs/MESSAGING.md §"Clock windows and the one merge
 * rule").
 */
export function mergeClockWindows(
  windows: readonly ClockWindow[],
): ClockWindow[] {
  const sorted = windows
    .filter(isOrderedClockWindow)
    .map((w) => ({ start: w.start, end: w.end }))
    .sort((a, b) =>
      a.start === b.start
        ? a.end < b.end
          ? -1
          : a.end > b.end
            ? 1
            : 0
        : a.start < b.start
          ? -1
          : 1,
    );
  const out: ClockWindow[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    // Sorted by start, so `w.start <= last.end` catches both overlap (<) and
    // mere touching (=).
    if (last && w.start <= last.end) {
      if (w.end > last.end) last.end = w.end;
    } else {
      out.push(w);
    }
  }
  return out;
}

/** A hand-marked "I'm free here" window — purely manual, with no computed
 *  free/busy behind it (docs/MESSAGING.md §"Marks: drawn, not computed").
 *
 *  **RENDER WHAT YOU ARE GIVEN.** Every write re-merges a date's windows, but
 *  two writes racing on one date are not serialized, so a read CAN catch one
 *  person's windows overlapping. It self-corrects on the next write; a UI that
 *  divides by "windows can't overlap" would not.
 */
export const AvailabilityMark = z.object({
  /**
   * OPAQUE, server-assigned. **Never parse it** — some rows encode `[user,
   * date]` and newer ones encode neither — and never treat it as sufficient:
   * the server scopes every write by the caller's user id as well.
   *
   * ABSENT means "not a persisted mark": the computed free-time layer reuses
   * this shape for schedule-derived segments, which nobody drew and nothing can
   * update or delete. `.min(1)`, so `""` is not a third state
   * (docs/MESSAGING.md §"Opaque ids and the empty-string trap").
   */
  id: z.string().min(1).optional(),
  user: z.string(),
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
});
export type AvailabilityMark = z.infer<typeof AvailabilityMark>;

/** A mark that is persisted and therefore always addressable. Use this wherever
 *  a row must be editable or deletable, so a computed segment cannot be handed
 *  to a delete by mistake. */
export const SavedAvailabilityMark = AvailabilityMark.extend({
  id: z.string().min(1),
});
export type SavedAvailabilityMark = z.infer<typeof SavedAvailabilityMark>;

/** Draw one free-time window.
 *
 *  `id` ABSENT creates; `id` PRESENT re-draws that window, including onto a
 *  different `date`, which MOVES it rather than cloning it. An `id` naming no
 *  window is treated as a create — the id says which window is being edited, it
 *  is not a lock, and a stale one must not throw away the user's drag. Either
 *  way the server's merged answer is the truth, not the client's mirror.
 */
export const SaveAvailabilityMarkRequest = z
  .object({
    id: z.string().min(1).optional(),
    date: z.iso.date(),
    start: ClockTime,
    end: ClockTime,
  })
  .refine((m) => isOrderedClockWindow(m), {
    message: "end must be after start",
  });
export type SaveAvailabilityMarkRequest = z.infer<
  typeof SaveAvailabilityMarkRequest
>;

/** Idempotent: an id naming no window of the caller's is a no-op, not an
 *  error. */
export const DeleteAvailabilityMarkRequest = z.object({
  id: z.string().min(1),
});
export type DeleteAvailabilityMarkRequest = z.infer<
  typeof DeleteAvailabilityMarkRequest
>;

/** Clear EVERY window drawn on one date, unlike the per-window delete above. */
export const ClearAvailabilityMarksRequest = z.object({
  date: z.iso.date(),
});
export type ClearAvailabilityMarksRequest = z.infer<
  typeof ClearAvailabilityMarksRequest
>;

export const CircleFreeWindow = z.object({
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
  /** Members free through this WHOLE window, not part of it. */
  userIds: z.array(z.string()),
});
export type CircleFreeWindow = z.infer<typeof CircleFreeWindow>;

/** `members` carries everyone, `shares` false included, so a surface can say who
 *  has not shared rather than silently omitting them. */
export const CircleAvailability = z.object({
  members: z.array(z.object({ userId: z.string(), shares: z.boolean() })),
  windows: z.array(CircleFreeWindow),
});
export type CircleAvailability = z.infer<typeof CircleAvailability>;

export const Meetup = z.object({
  id: z.string(),
  with: PublicUser,
  direction: z.enum(["in", "out"]),
  date: z.iso.date(),
  startLocal: ClockTime,
  durationMin: z.number().int().min(15).max(720),
  title: z.string().min(1),
  status: z.enum(["pending", "accepted", "declined"]),
  createdAt: z.iso.datetime(),
});
export type Meetup = z.infer<typeof Meetup>;

export const ProposeMeetupRequest = z.object({
  friendUserId: z.string(),
  date: z.iso.date(),
  start: ClockTime,
  durationMin: z.number().int().min(15).max(720).default(90),
  title: z.string().min(1).max(120),
});
export type ProposeMeetupRequest = z.infer<typeof ProposeMeetupRequest>;

/**
 * A window someone is open to hang out in. `once` is ADDITIVE on top of the
 * `weekly` baseline, not a replacement for it. Mutual-free matching intersects
 * these with the person's real calendar gaps, so a window is an offer rather
 * than a promise. No overnight windows.
 */
const availabilityWindowShape = {
  kind: z.enum(["weekly", "once"]).default("weekly"),
  /** Weekly only. */
  days: z.array(Weekday).default([]),
  /** Once only. */
  date: z.iso.date().optional(),
  start: ClockTime,
  end: ClockTime,
  /** RESERVES the window to one circle — blocked for every other circle and
   *  1:1 friend. Unset = open to all. */
  circleId: z.string().optional(),
  label: z.string().max(40).optional(),
};
export const AvailabilityWindowInput = z
  .object(availabilityWindowShape)
  .refine((w) => w.end > w.start, {
    message: "End must be after start",
    path: ["end"],
  })
  .refine((w) => (w.kind === "once" ? !!w.date : w.days.length >= 1), {
    message: "Pick at least one day, or a date for a one-time window",
    path: ["days"],
  });
export type AvailabilityWindowInput = z.infer<typeof AvailabilityWindowInput>;

export const AvailabilityWindow = z.object({
  id: z.string(),
  ...availabilityWindowShape,
});
export type AvailabilityWindow = z.infer<typeof AvailabilityWindow>;

/** Replace-all the caller's open-hours windows (superform-friendly). */
export const SetAvailabilityWindowsRequest = z.object({
  windows: z.array(AvailabilityWindowInput).max(40),
});
export type SetAvailabilityWindowsRequest = z.infer<
  typeof SetAvailabilityWindowsRequest
>;

/** Append a single window — the Days-tab "offer free time" flow. */
export const AddAvailabilityWindowRequest = AvailabilityWindowInput;
export type AddAvailabilityWindowRequest = z.infer<
  typeof AddAvailabilityWindowRequest
>;

/** A free gap in my own day — seeds one-time availability slots. */
export const FreeGap = z.object({ start: ClockTime, end: ClockTime });
export type FreeGap = z.infer<typeof FreeGap>;

/** Grant-based visibility: free/busy reaches someone only if it was granted.
 *
 *  **NOT THE ONLY DOOR** — `CalendarFeed.publicToken` (calendar.ts) publishes
 *  the same free/busy at an unauthenticated url, outside this model, so
 *  anything answering "who can see when I'm free" must consult both. */
export const AvailabilityScope = z.enum(["everyone", "circle", "person"]);
export type AvailabilityScope = z.infer<typeof AvailabilityScope>;

export const AvailabilityGrant = z.object({
  id: z.string(),
  scope: AvailabilityScope,
  /** Present for scope "circle". */
  circle: z
    .object({ id: z.string(), name: z.string(), emoji: z.string().optional() })
    .optional(),
  /** Present for scope "person". */
  person: PublicUser.optional(),
  /** When access ends; unset = forever. */
  expiresAt: z.iso.datetime().optional(),
  createdAt: z.iso.datetime(),
});
export type AvailabilityGrant = z.infer<typeof AvailabilityGrant>;

export const AddAvailabilityGrantRequest = z.object({
  scope: AvailabilityScope,
  /** The circle id (scope "circle") or user id (scope "person"). */
  targetId: z.string().optional(),
  /** ISO datetime; unset = forever. */
  expiresAt: z.iso.datetime().optional(),
});
export type AddAvailabilityGrantRequest = z.infer<
  typeof AddAvailabilityGrantRequest
>;

/** The reply only ever PREFILLS the project form's editable step list; with no
 *  key configured the form simply starts empty (`aiAvailable: false`). */
export const SuggestProjectPlanRequest = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  targetDate: z.iso.date().optional(),
});
export type SuggestProjectPlanRequest = z.infer<
  typeof SuggestProjectPlanRequest
>;

export const ProjectPlanSuggestion = z.object({
  steps: z.array(CreateProjectStepInline).max(20).default([]),
  note: z.string().max(240).optional(),
});
export type ProjectPlanSuggestion = z.infer<typeof ProjectPlanSuggestion>;

export const SuggestProjectPlanResponse = z.object({
  aiAvailable: z.boolean(),
  suggestion: ProjectPlanSuggestion.optional(),
});
export type SuggestProjectPlanResponse = z.infer<
  typeof SuggestProjectPlanResponse
>;
