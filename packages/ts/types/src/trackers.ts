// A tracker: a shared metric with a dated numeric series, its groups, and
// the local-day helper every capture buckets by.

import { z } from "zod";

// ── Tracker: a shared metric with a dated numeric series ─────────────────────
// A tracker is a named thing the user counts per day ("Anime episodes", "Game
// hours", "Stuck to my plan"). Its dated readings live in ONE `data` blob
// (`counts[YYYY-MM-DD] = n`, `0`/absent = nothing logged) so the whole series is
// read and shared in a single row — every dashboard placement that points at the
// same tracker id sees the same live data. Edits are retroactive AND future: set
// any date key. The heatmap/histogram/line widget is just a VIEW over this.

/** How a tracker's counts are produced:
 *  - `manual`   : the user taps to log (the off-app metrics — water, pushups).
 *  - `derived`  : computed on read from an ambient app signal (see {@link TrackerSignalSpec}).
 *  - `external` : ingested from an outside caller (the documented `api` shape).
 *  Legacy `self`/`activity`/`api` rows are mapped forward on read (preprocess). */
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

/** Which subsystem an ambient signal observes. Adding a system = a NEW ENUM VALUE
 *  + one derivation branch — never a schema/column change (the provider-agnostic
 *  rule in CLAUDE.md). */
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

/** A first-class reusable collection ("Family" = people, "Anime" = shows). Defined
 *  once, referenced by many trackers; a tracker pairs it with its own metric + fold.
 *  `refKind` gates which signals can use it. */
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

/** Record an ambient activity for a captured system (the ONE sanctioned explicit
 *  mark — for commitments/amenities, which have no other interaction to observe).
 *  `ref` is the entity id (amenity: its label); `day` defaults to today. */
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

/** Systems the ONE sanctioned explicit mark (`POST /tracker/mark`) may write:
 *  commitments and amenities, which have no other interaction to observe. A
 *  strict subset of {@link CAPTURED_SYSTEMS} — `rhythm` and `media` are captured
 *  automatically as a repository side-effect, so they must NOT get a second,
 *  hand-driven write door (that would double-count). */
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
   * Optional daily goal — drives the heatmap color ceiling AND the
   * "you haven't hit this in N days" nudge.
   *
   * **It is no longer private once this tracker is bound to a comparison.** It
   * resolves that member's completion criterion ({@link memberCriterion}) and
   * travels to the comparison's audience as
   * {@link ComparisonMemberSeries.goal}, so a row reads "8 of 12 cups" to
   * everybody who can see the chart. That makes editing this number from the
   * ordinary tracker form — a surface with no comparison anywhere in it —
   * change what a group sees, which is a consequence a form that says nothing
   * about it will surprise somebody with. Same for `unit` above.
   *
   * The comparison's own shared target is a DEFAULT, never a write: nothing in
   * a comparison edits this field, and this field edits nothing in a comparison
   * (see {@link TrackerComparison.target}).
   *
   * **Absent and `0` are different statements, and a form must not blur them.
   * Absent lets the group's shared default apply; `0` deliberately blocks it.**
   * Absent is "no goal of my own": no ceiling on the heatmap, and inside a
   * comparison the shared target becomes this member's criterion wherever the
   * units allow it ({@link memberCriterion} rule 3) — so an absent goal is how
   * somebody takes the group's number rather than how they opt out of having
   * one. `0` is a goal OF zero — an abstinence goal, "none today", a real thing
   * to have set — and it is stored, it travels, and it stops the shared default
   * dead ({@link memberCriterion} rule 2 consults nothing else once a member's
   * own target is present). What it can never be is a DENOMINATOR: zero
   * resolves to no goal for the criterion and draws no heatmap ceiling, so
   * nothing is ever measured as a fraction of it.
   *
   * A negative is neither, and clamping one with `Math.max(0, …)` invents an
   * abstinence goal the user never typed — and, with it, a refusal of the
   * group's default nobody asked for. Reject the input instead, so the person
   * who meant `5` and typed `-5` is told, not silently given a goal.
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

/** Lightweight tracker meta without the (potentially large) series blob — for
 *  pickers/lists where the full history isn't needed. */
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
 * REPLACES the series wholesale (the deletion-safe path); meta fields merge —
 * so **an absent meta key leaves the stored value alone.**
 *
 * That merge is why `target` is NULLABLE, for the same reason
 * {@link UpdateTodoRequest.remindAt} is: `.optional()` alone cannot say "the
 * user cleared the daily goal", because absent and cleared look identical on
 * the wire, and the old goal quietly survived every attempt to remove it.
 *
 * **Absent leaves the stored goal; `null` REMOVES it; a number replaces it.**
 * `0` is never the eraser — it is a goal of zero, which is a different
 * statement (see {@link Tracker.target}).
 *
 * This is not only about the tracker's own form. A bound tracker's `target`
 * travels to a comparison's audience as {@link ComparisonMemberSeries.goal} and
 * resolves that member's completion criterion, so a goal that could be set but
 * never removed would leave somebody permanently measured against a number they
 * had stopped choosing. {@link UpdateComparisonRequest.target} spells the same
 * rule for the comparison's own shared default.
 *
 * **A form built on this must SEED every nullable field below from the tracker
 * it is editing.** `sveltekit-superforms` infers `null` as the default for a
 * nullable field — `zod4(UpdateTrackerRequest).defaults` is `{ target: null,
 * unit: null, signal: null }` — so a form initialised from the bare schema
 * submits a CLEAR for a goal, a unit and an ambient signal nobody touched.
 *
 * ```ts
 * defaults({ target: tracker.target ?? null }, zod4(UpdateTrackerRequest))
 * ```
 *
 * Correct in both directions: it restates an existing goal, and for a tracker
 * that has none, `null` clears nothing. **The seed goes FIRST** —
 * `defaults(data, adapter, options?)` is the real signature, and it is what
 * every existing call in this repo passes (`defaults(seed(), zod4(…))`).
 * Reversed, the second argument is read as `SuperSchemaOptions` (`{ id?,
 * defaults? }`), the seed is discarded, and the form starts on the schema's own
 * `{ target: null }` — which is precisely the silent clear this paragraph
 * exists to prevent. `tsc` does reject the reversed call, but as a wall of
 * overload mismatches whose nearest "fix" is the broken one.
 */
export const UpdateTrackerRequest = CreateTrackerRequest.partial().extend({
  data: TrackerData.optional(),
  // Nullability layered onto the SAME field schema, so the sign limit can never
  // drift from the create form's.
  target: CreateTrackerRequest.shape.target.nullable(),
  /**
   * The other clearable field, and for the same merge reason. A self-logged
   * tracker's unit is free text the editor lets you empty; switching one to an
   * ambient signal that has no unit of its own says the same thing. Both used
   * to leave the old word standing next to numbers it no longer described —
   * and a unit is not decoration here, it is what
   * {@link TrackerComparison.unit} matches a member against
   * ({@link sameUnit}), so a stale one changes who is measured how.
   *
   * `null` REMOVES it; absent leaves it; a string replaces it.
   * {@link UpdateComparisonRequest.unit} spells the same rule on the
   * comparison's side.
   */
  unit: CreateTrackerRequest.shape.unit.nullable(),
  /**
   * The third clearable field, and the one a person reaches for by changing
   * their mind about the whole tracker: **"stop deriving this — I'll log it
   * myself."**
   *
   * A `derived` tracker's days are not stored, they are computed from this spec
   * on every read ({@link TrackerSignalSpec}), so the spec IS the series. While
   * `.optional()` was the only thing this field could say, there was no way to
   * withdraw one: absent meant "I didn't touch this", the stored spec stood, and
   * a tracker switched to self-logged kept a live description of an ambient
   * signal its owner had walked away from.
   *
   * `null` REMOVES it; absent leaves it; a spec replaces it — and "replaces" is
   * whole-object, never a merge, so re-pointing a tracker from a group to inline
   * sources leaves no stale `groupId` behind ({@link
   * TrackerRepository.setSignal}).
   *
   * **This does not touch `source`, and `source` does not touch this.** They are
   * two facts about a tracker, and a patch that mentions one says nothing about
   * the other — a server that inferred the clear from `source: "manual"` would
   * destroy a spec the caller never mentioned, which is the exact rule ("an
   * absent key leaves the stored value alone") this whole family of nullable
   * fields exists to keep. The tracker editor sends BOTH, because it is the one
   * surface that shows both controls at once and knows what it is replacing.
   *
   * A `derived` tracker whose spec is cleared and left derived simply derives an
   * empty series — the same nothing it shows when a spec resolves to no sources.
   * The editor's own validation is what stops somebody parking there; the wire
   * stays free to make the change in two steps.
   */
  signal: CreateTrackerRequest.shape.signal.nullable(),
});
export type UpdateTrackerRequest = z.infer<typeof UpdateTrackerRequest>;

/** External/API ingestion: merge (default) or replace dated readings. This is
 *  the shape the "api" source documents to callers. */
export const IngestTrackerRequest = z.object({
  entries: z
    .array(z.object({ date: z.iso.date(), value: z.number() }))
    .max(2000),
  mode: z.enum(["merge", "replace"]).default("merge"),
});
export type IngestTrackerRequest = z.infer<typeof IngestTrackerRequest>;
