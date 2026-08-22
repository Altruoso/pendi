// A tracker: a shared metric with a dated numeric series, its groups, and
// the local-day helper every capture buckets by.

import { z } from "zod";

// A tracker's whole dated series lives in ONE `data` blob, so every widget
// pointing at the same tracker id sees the same live data and any date key —
// past or future — is settable. docs/TRACKERS.md.

/** How a tracker's counts are produced:
 *  - `manual`   : the user taps to log.
 *  - `derived`  : computed on read from {@link TrackerSignalSpec}.
 *  - `external` : ingested from an outside caller.
 *  The preprocess maps forward the names these three used to have. */
export const TrackerSource = z.preprocess(
  (v) =>
    v === "self"
      ? "manual"
      : v === "activity"
        ? "derived"
        : v === "api"
          ? "external"
          : v,
  z.enum(["manual", "derived", "external"]),
);
export type TrackerSource = z.infer<typeof TrackerSource>;

/** Which subsystem an ambient signal observes. */
export const TrackerSystem = z.enum([
  "plan",
  "pursuit",
  "project",
  "rhythm",
  "commitment",
  "amenity",
  "reader",
  "library",
  "messages",
  "reactions",
  "stories",
  "media",
]);
export type TrackerSystem = z.infer<typeof TrackerSystem>;

/** The ref namespace a group's members live in (people / shows / …). A group is
 *  usable by any signal whose catalog `refKind` matches. */
export const TrackerRefKind = z.enum([
  "conversation",
  "pursuit",
  "project",
  "rhythm",
  "commitment",
  "amenity",
  "media",
  "libraryKind",
]);
export type TrackerRefKind = z.infer<typeof TrackerRefKind>;

/** How MANY sources fold into one daily number: total, presence ("did I do any"),
 *  distinct-active count ("how many of them"), or peak. */
export const TrackerAggregate = z.enum(["sum", "any", "distinct", "max"]);
export type TrackerAggregate = z.infer<typeof TrackerAggregate>;

/** ONE ambient source: WHAT to observe + an optional specific `ref` (an entity /
 *  counterparty) XOR a `filter` (a dynamic set the server resolves per-system,
 *  e.g. `{ kind: "anime" }` → every tracked anime). Omitting both = the whole
 *  system for that user. */
export const TrackerSignal = z.object({
  system: TrackerSystem,
  metric: z.string().max(48),
  ref: z.string().max(160).optional(),
  filter: z.record(z.string(), z.string()).optional(),
});
export type TrackerSignal = z.infer<typeof TrackerSignal>;

/** The composite a `derived` tracker holds. Effective sources = inline `sources`
 *  ∪ the referenced group's members (mapped into this `system`/`metric`), folded
 *  by `aggregate`. Zero sources + no group ⇒ the `system`/`metric` itself is the
 *  single source. One source ⇒ a plain single signal. */
export const TrackerSignalSpec = z.object({
  system: TrackerSystem,
  metric: z.string().max(48),
  sources: z.array(TrackerSignal).max(200).optional(),
  groupId: z.string().optional(),
  aggregate: TrackerAggregate.default("sum"),
});
export type TrackerSignalSpec = z.infer<typeof TrackerSignalSpec>;

/** A member of a reusable group: a specific entity `ref` OR a dynamic `filter`. */
export const TrackerGroupMember = z.object({
  ref: z.string().max(160).optional(),
  label: z.string().max(120).optional(),
  filter: z.record(z.string(), z.string()).optional(),
});
export type TrackerGroupMember = z.infer<typeof TrackerGroupMember>;

/** A reusable collection ("Family" = people, "Anime" = shows), defined once and
 *  referenced by many trackers, each pairing it with its own metric and fold. */
export const TrackerGroup = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  refKind: TrackerRefKind,
  members: z.array(TrackerGroupMember).max(500).default([]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
});
export type TrackerGroup = z.infer<typeof TrackerGroup>;

export const CreateTrackerGroupRequest = z.object({
  name: z.string().min(1).max(80),
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  refKind: TrackerRefKind,
  members: z.array(TrackerGroupMember).max(500).optional(),
});
export type CreateTrackerGroupRequest = z.infer<
  typeof CreateTrackerGroupRequest
>;

export const UpdateTrackerGroupRequest = CreateTrackerGroupRequest.partial();
export type UpdateTrackerGroupRequest = z.infer<
  typeof UpdateTrackerGroupRequest
>;

/** Today (or any Date) as a LOCAL `YYYY-MM-DD` — the one canonical day helper for
 *  the tracker system. The `activity_counter` capture table and the heatmap both
 *  bucket by the user's LOCAL day, so a capture/tracker day must come from HERE,
 *  never `new Date().toISOString().slice(0,10)` (that is the UTC day and lands an
 *  evening action on tomorrow's cell for anyone west of UTC). */
export function localDayISO(d: Date = new Date()): string {
  const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The ONE sanctioned explicit mark, for systems with no other interaction to
 *  observe. `ref` is the entity id — for an amenity, its label. */
export const MarkActivityRequest = z.object({
  system: TrackerSystem,
  ref: z.string().min(1).max(160),
  day: z.iso.date().optional(),
  // Add-only: a mark records a doing, so the delta must be positive (the
  // `activity_counter` never decrements). Defaults to +1 server-side.
  delta: z.number().int().positive().optional(),
});
export type MarkActivityRequest = z.infer<typeof MarkActivityRequest>;

/** Systems whose per-day series is fed by the capture table (`activity_counter`). */
export const CAPTURED_SYSTEMS: readonly TrackerSystem[] = [
  "rhythm",
  "commitment",
  "amenity",
  "media",
];

/** Systems `POST /tracker/mark` may write. A strict subset of
 *  {@link CAPTURED_SYSTEMS}: the ones left out are captured automatically as a
 *  repository side-effect, so a second hand-driven door would double-count. */
export const MARKABLE_SYSTEMS: readonly TrackerSystem[] = [
  "commitment",
  "amenity",
];

/** The dated series, blob-encoded. `counts` maps a local `YYYY-MM-DD` to that
 *  day's value; a missing/`0` key is an un-logged day. `notes` is optional
 *  free text per day. Replaced WHOLESALE on write (never nested-MERGEd) so
 *  removing a day actually deletes it. */
export const TrackerData = z.object({
  counts: z.record(z.string(), z.number()).default({}),
  notes: z.record(z.string(), z.string()).optional(),
});
export type TrackerData = z.infer<typeof TrackerData>;

export const Tracker = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(), // "episodes", "hours", "min"
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(), // a kind/accent token key, e.g. "connection"
  source: TrackerSource.default("manual"),
  /** For `derived` trackers: the ambient signal(s) this surfaces. */
  signal: TrackerSignalSpec.optional(),
  /** Legacy single-metric derived trackers — read-only, migrated into `signal`
   *  on read (see {@link trackerWithSignal}). No new writes. */
  activityMetric: z.string().max(48).optional(),
  /**
   * Optional daily goal.
   *
   * **Absent, `0` and a negative say three different things.** Absent is "no
   * goal of my own", which lets a comparison's shared target apply where the
   * units allow; `0` is a goal OF zero — abstinence — which blocks that default
   * dead and can never be a DENOMINATOR; a negative is neither, so reject it
   * rather than clamp it into a goal nobody typed.
   *
   * **Not private once the tracker is bound to a comparison**: this and `unit`
   * resolve that member's criterion and travel to the comparison's audience, so
   * an edit here changes what a group sees. The traffic is one-way — a shared
   * target never writes back. docs/TRACKERS.md §"The daily goal".
   */
  target: z.number().nonnegative().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
  data: TrackerData.default({ counts: {} }),
});
export type Tracker = z.infer<typeof Tracker>;

/** Back-fill a legacy derived tracker's `signal` from `activityMetric` on read, so
 *  old `activity` rows keep rendering. Idempotent; a no-op once `signal` exists. */
export function trackerWithSignal(t: Tracker): Tracker {
  if (t.source === "derived" && !t.signal && t.activityMetric) {
    return {
      ...t,
      signal: { system: "plan", metric: t.activityMetric, aggregate: "sum" },
    };
  }
  return t;
}

/** Tracker meta without the potentially large series blob. */
export const TrackerSummary = Tracker.omit({ data: true });
export type TrackerSummary = z.infer<typeof TrackerSummary>;

export const CreateTrackerRequest = z.object({
  name: z.string().min(1).max(80),
  unit: z.string().max(24).optional(),
  emoji: z.string().max(16).optional(),
  color: z.string().max(32).optional(),
  source: TrackerSource.optional(),
  /** For `derived` trackers — the ambient signal(s) to surface. */
  signal: TrackerSignalSpec.optional(),
  activityMetric: z.string().max(48).optional(),
  /** Optional daily goal. Absent is "no goal of my own", which lets a
   *  comparison's shared target apply; `0` is a goal OF zero, which blocks it.
   *  See {@link Tracker.target} — same field, same rule, and the same reason a
   *  negative must be REJECTED rather than clamped to 0. */
  target: z.number().nonnegative().optional(),
});
export type CreateTrackerRequest = z.infer<typeof CreateTrackerRequest>;

/**
 * Patch a tracker's meta and/or its whole series blob. `data`, when present,
 * REPLACES the series wholesale, which is what makes removing a day possible;
 * meta fields MERGE, so **an absent meta key leaves the stored value alone**
 * (`UpdateTodoRequest` in todos.ts states the family rule).
 *
 * **Absent leaves it; `null` REMOVES it; a value replaces it.** `0` is never the
 * eraser for `target` — it is a goal of zero (see {@link Tracker.target}).
 *
 * **A form built on this must SEED every nullable field below from the tracker
 * it is editing.** `sveltekit-superforms` defaults a nullable to `null`, so a
 * form started on the bare schema submits a CLEAR for a goal, a unit and a
 * signal nobody touched. docs/TRACKERS.md §"Editing a tracker".
 */
export const UpdateTrackerRequest = CreateTrackerRequest.partial().extend({
  data: TrackerData.optional(),
  // Nullability layered onto the SAME field schema, so the sign limit cannot
  // drift from the create form's.
  target: CreateTrackerRequest.shape.target.nullable(),
  /** What a comparison matches a member against (`sameUnit`, comparisons.ts),
   *  so a stale one left beside numbers it no longer describes changes who is
   *  measured how. */
  unit: CreateTrackerRequest.shape.unit.nullable(),
  /**
   * A `derived` tracker's days are computed from this spec on every read, so the
   * spec IS the series. Replaced whole-object, never merged, so re-pointing from
   * a group to inline sources leaves no stale `groupId` behind.
   *
   * **This does not touch `source`, and `source` does not touch this**: a server
   * inferring the clear from `source: "manual"` would destroy a spec the caller
   * never mentioned. A cleared spec on a still-`derived` tracker is a legal
   * state deriving an empty series; only the editor's own validation keeps
   * anyone from parking there.
   */
  signal: CreateTrackerRequest.shape.signal.nullable(),
});
export type UpdateTrackerRequest = z.infer<typeof UpdateTrackerRequest>;

/**
 * Move ONE day's number by a signed amount — the only write safe to make from
 * two places at once. {@link UpdateTrackerRequest} replaces the whole series, so
 * two taps that both read `3` both write `4` and one is simply gone; a delta is
 * applied by the server against whatever it currently holds.
 *
 * The rules the endpoint applies, stated once so every door agrees:
 *
 * - **Negative is the undo of a mis-tap**, not a separate verb.
 * - **The result floors at 0**, so undoing more than was logged is harmless.
 * - **A result of 0 DELETES the day key**, so an over-undone day reads as
 *   un-logged rather than as a deliberate zero.
 * - **Only `manual` trackers accept it.** A derived tracker's days are recomputed
 *   on every read, and an external one belongs to its ingesting caller.
 */
export const LogTrackerRequest = z.object({
  /** The local day to move. Absent = today, bucketed by `tz` rather than by the
   *  server's clock, because a tap at 11pm belongs to the day the person is
   *  living in ({@link localDayISO} states the same rule). */
  date: z.iso.date().optional(),
  delta: z.number().finite().min(-10000).max(10000),
  /** The client's `getTimezoneOffset()` in MINUTES. Used only when `date` is
   *  absent; a caller naming a date has already decided which day it means. */
  tz: z.number().int().optional(),
});
export type LogTrackerRequest = z.infer<typeof LogTrackerRequest>;

/** The authoritative post-write value, so a client renders the server's answer
 *  instead of its own guess. `value: 0` means the day key was REMOVED. */
export const LogTrackerResponse = z.object({
  date: z.iso.date(),
  value: z.number(),
});
export type LogTrackerResponse = z.infer<typeof LogTrackerResponse>;

/** The shape an `external` tracker's ingesting caller posts. */
export const IngestTrackerRequest = z.object({
  entries: z
    .array(z.object({ date: z.iso.date(), value: z.number() }))
    .max(2000),
  mode: z.enum(["merge", "replace"]).default("merge"),
});
export type IngestTrackerRequest = z.infer<typeof IngestTrackerRequest>;
