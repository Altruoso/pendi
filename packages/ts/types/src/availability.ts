// When someone is free: clock windows and the one merge rule, availability
// marks, shared open hours and their grants, meetups, and a suggested plan.

import { z } from "zod";
import { ClockTime, Weekday } from "./core.js";
import { CreateProjectStepInline } from "./projects.js";
import { PublicUser } from "./social.js";

// ── Clock windows: the one merge rule, shared by the server and the graph ────
//
// A stretch of one day, as two `ClockTime`s. `ClockTime` is zero-padded 24-hour
// "HH:MM", so LEXICOGRAPHIC order is chronological order and every comparison
// below is a plain string compare — no parsing, no Date, no timezone.

/** A stretch of one calendar day, wall-clock. Half-open: `start` is covered,
 *  `end` is not, so 09:00–12:00 and 12:00–14:00 touch without overlapping. */
export type ClockWindow = { start: string; end: string };

/** Does this window cover at least one minute? Windows are half-open, so an
 *  `end` equal to (or before) `start` covers nothing at all. Exported because
 *  the request schema and the merge below must agree on the answer. */
export function isOrderedClockWindow(w: ClockWindow): boolean {
  return w.start < w.end;
}

/**
 * The canonical shape of a day's free-time windows: sorted, and merged so that
 * no two windows overlap OR touch. 09:00–12:00 plus 11:00–14:00 is one
 * 09:00–14:00; so is 09:00–12:00 plus 12:00–14:00, because a seam between two
 * abutting windows is a line the user never drew.
 *
 * ONE implementation on purpose. The server runs this before every write (its
 * answer is the truth) and the graph runs it to paint the same result before
 * the round trip lands. Two copies would drift, and the drift would show as
 * the UI rendering a merge the server did not perform — invisible until a
 * refetch silently rearranged someone's day.
 *
 * Total: windows that cover nothing (`end <= start`) are dropped rather than
 * throwing, so a caller can never persist a backwards window. Inputs are
 * assumed to be well-formed `ClockTime` — the request schema and the database
 * are the two sources, and both are already constrained to it.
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
    // Sorted by start, so `w.start <= last.end` covers both cases at once:
    // overlapping (strictly less) and merely touching (equal).
    if (last && w.start <= last.end) {
      if (w.end > last.end) last.end = w.end;
    } else {
      out.push(w);
    }
  }
  return out;
}

/** A hand-marked "I'm free here" window — the availability graph's one shape.
 *  Purely manual (the whole point: no computed free/busy behind it), shown to
 *  the friends/circle-mates the surface already connects you to. `user` is the
 *  id; the surfaces showing marks already hold the PublicUsers (the friend
 *  edge, the circle's members).
 *
 *  A user may mark SEVERAL windows on one date. Every server write re-merges
 *  the date through `mergeClockWindows`, so what comes back is normally
 *  disjoint and non-touching per person. RENDER WHAT YOU ARE GIVEN rather than
 *  assuming it: there is no unique index behind that, and two writes racing on
 *  one date are not serialized (see `saveWindow` in the marks repository), so a
 *  read can catch one person's windows overlapping. It self-corrects on the
 *  next write to that date; a UI that divides by "windows can't overlap" would
 *  not.
 */
export const AvailabilityMark = z.object({
  /**
   * OPAQUE, server-assigned handle for one drawn window. Never parse it and
   * never assume it encodes anything: rows written before multi-window support
   * derive it from the old composite `[user, date]` record id and DO encode
   * both, rows written since derive it from a random record id and encode
   * neither. It identifies a window only in combination with its owner — the
   * server scopes every write by the caller's user id as well.
   *
   * ABSENT means "this is not a persisted mark". The computed free-time layer
   * (`getAvailabilityFree`) reuses this shape for schedule-derived segments,
   * which nobody drew and nothing can update or delete. Every row from the
   * marks endpoint carries one — see `SavedAvailabilityMark`.
   *
   * Absent is the ONLY way to say that: `.min(1)`, so `""` is not a third
   * state. Every id-bearing schema here agrees, because a UI asks "is this
   * addressable?" with whichever of `m.id !== undefined`, `m.id != null` and
   * `if (m.id)` came to hand, and `""` answers those three differently.
   */
  id: z.string().min(1).optional(),
  user: z.string(),
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
});
export type AvailabilityMark = z.infer<typeof AvailabilityMark>;

/** A mark as the marks endpoint returns it: persisted, and therefore always
 *  addressable. Use this wherever a row must be editable/deletable, so a
 *  computed segment (no id) can't be handed to a delete by mistake.
 *
 *  `.min(1)`, matching both DTOs on the other half of the contract. Required-
 *  but-possibly-empty would be a guard with a hole in exactly the shape it
 *  guards against: `""` would parse here, render a bar, and then be refused by
 *  `DeleteAvailabilityMarkRequest` — a mark the user can see and cannot
 *  delete, which is the failure this type exists to make impossible. Extended
 *  off the UNREFINED `AvailabilityMark`, so no `.omit()`/`.partial()` trap. */
export const SavedAvailabilityMark = AvailabilityMark.extend({
  id: z.string().min(1),
});
export type SavedAvailabilityMark = z.infer<typeof SavedAvailabilityMark>;

/** Draw one free-time window (a drag on the graph); end must be after start.
 *
 *  `id` absent = create a new window on that date. `id` present = re-draw THAT
 *  window (a move, a resize) — including onto a different `date`, which moves
 *  it rather than cloning it. Either way the server merges the result into the
 *  date's existing windows, so a drag across a neighbour yields one wider
 *  window rather than two overlapping bars, and its answer — not the client's
 *  optimistic mirror of it — is the truth. An `id` that names no window at all
 *  is treated as a create: the id says which window is being edited, it is not
 *  a lock, and a stale one must not throw away the user's drag.
 */
export const SaveAvailabilityMarkRequest = z
  .object({
    /** `.min(1)` deliberately, matching `DeleteAvailabilityMarkRequest`: an id
     *  is either absent or a non-empty opaque token, and the two halves of the
     *  same contract must not disagree about which. Without it `""` parses,
     *  and a server then has to decide for itself whether the empty string
     *  means "create" or "edit the window called ''" — two readings of one
     *  value, in code that has no reason to hold both. */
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

/** Remove ONE drawn window, addressed by its opaque id. Idempotent: an id that
 *  names no window of the caller's is a no-op, not an error — the caller asked
 *  for it to be gone and it is. */
export const DeleteAvailabilityMarkRequest = z.object({
  id: z.string().min(1),
});
export type DeleteAvailabilityMarkRequest = z.infer<
  typeof DeleteAvailabilityMarkRequest
>;

/** Clear EVERY window I drew on one date (the day's ×). Kept alongside the
 *  per-window delete because that gesture exists and losing it would be a
 *  regression. */
export const ClearAvailabilityMarksRequest = z.object({
  date: z.iso.date(),
});
export type ClearAvailabilityMarksRequest = z.infer<
  typeof ClearAvailabilityMarksRequest
>;

/** A circle free window annotated with WHICH members are free in it — powers the
 *  group view's avatars and the "at least N free" subset slider. */
export const CircleFreeWindow = z.object({
  date: z.iso.date(),
  start: ClockTime,
  end: ClockTime,
  /** Member userIds free during this whole window. */
  userIds: z.array(z.string()),
});
export type CircleFreeWindow = z.infer<typeof CircleFreeWindow>;

/** Per-circle availability: each member's sharing status (so the UI can say who
 *  has/hasn't shared) plus the candidate free windows with member attribution. */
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
 * A window when I'm open to hang out. `kind:"weekly"` repeats on `days` and is
 * my standing open hours; `kind:"once"` is a one-off offer on `date` (additive
 * on top of the weekly baseline). Set `circleId` to COMMIT (reserve) the window
 * to one circle — open to that circle, and blocked for every other circle and
 * 1:1 friend. Mutual-free matching intersects these with my real calendar gaps.
 * No overnight windows (end must be after start).
 */
const availabilityWindowShape = {
  kind: z.enum(["weekly", "once"]).default("weekly"),
  /** Weekdays this repeats on (weekly only). */
  days: z.array(Weekday).default([]),
  /** The single calendar date (once only). */
  date: z.iso.date().optional(),
  start: ClockTime,
  end: ClockTime,
  /** Reserve this window to one circle; unset = open to all circles. */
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

/**
 * Availability visibility is grant-based: my free/busy is visible to someone
 * only if I've granted it — to EVERYONE I'm connected to, to a specific CIRCLE
 * (its members), or to a specific PERSON. Each grant is forever or expires.
 *
 * NOT THE ONLY DOOR. `CalendarFeed.publicToken` publishes the same free/busy
 * information at an unauthenticated url, deliberately outside this model —
 * every scope here names a relationship with another Pendi account, which means
 * nothing for a link handed to someone who does not have Pendi. Do not try to
 * express that feed as a scope value; do remember that anything answering "who
 * can see when I'm free" must consult both.
 */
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

/** Ask AI to draft a decomposition for the project form's "✨ Draft steps"
 *  button. The reply only ever PREFILLS the same editable step list; with no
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
