// The recurring schedule and its per-day overrides (the iCalendar
// master/override model), and the clashes a day cannot resolve on its own.

import { z } from "zod";
import {
  ActivityType,
  ClockTime,
  EnergyLevel,
  NatureTag,
  TaskAppeal,
  TimeKind,
} from "./core.js";
import { HealthSnapshot } from "./health.js";
import { DayCutoff } from "./media-catalog.js";
import {
  BlockOrigin,
  DayBalance,
  EnergyPoint,
  PlanBlock,
  QuotaReport,
  WeatherSummary,
} from "./plans.js";
import { GoalCategory, OnboardingProfile } from "./time-slices.js";

/**
 * What kind of clash this is. An ENUM so a new kind is a value, not a schema
 * change — the resolution surface switches on it and nothing else needs to move.
 */
export const PlanConflictKind = z.enum([
  /** Two things Pendi cannot move sit on the same minutes. The user has to
   *  decide, because Pendi shuffling either one would be rewriting a
   *  commitment it does not own. */
  "double_booked",
  /** Two IMPORTED events that look like the same real meeting arriving from
   *  two connected calendars, but whose foreign UIDs differ so they could not
   *  be merged automatically. Pendi asks; it never merges on a guess. */
  "suspected_duplicate",
]);
export type PlanConflictKind = z.infer<typeof PlanConflictKind>;

/**
 * A clash the day cannot resolve on its own.
 *
 * Deliberately NOT a repair instruction: Pendi surfaces the collision and the
 * user decides. Overlapping blocks are a supported rendering (the timeline packs
 * them side by side), so this type is about SEMANTICS — "these two genuinely
 * fight" — not about layout.
 */
/**
 * Separator between the uids in a {@link PlanConflict.id}.
 *
 * Exported and pinned because that id becomes the PERSISTED
 * `plan_conflict_decision.key`: changing it after release orphans every decision
 * a user has ever made, and they start being asked about clashes they already
 * settled.
 *
 * Engine-generated uids cannot contain it — they are slugs (`goal-<label>`,
 * `commit-<label>-<i>`, `extcal-<hash>`) run through charset filters. But
 * `RecurringBlock.uid` and `DayOverride.uid` are bare strings a CLIENT supplies,
 * so a uid holding a literal `|` would make `["a|b", "c"]` and `["a", "b|c"]`
 * produce the same id — one stored decision silently answering two different
 * clashes. Always build ids with {@link planConflictId}, which escapes it.
 */
export const PLAN_CONFLICT_UID_SEPARATOR = "|";

/**
 * The canonical {@link PlanConflict.id} for a kind and a set of block uids.
 *
 * One implementation, because this value is persisted: two tracks deriving it
 * independently is how the same clash ends up with two keys. Sorts (identity
 * must not depend on the order the placer emitted blocks in) and percent-escapes
 * the separator so the join is unambiguous for any uid a client can send.
 */
export function planConflictId(
  kind: PlanConflictKind,
  blockUids: readonly string[],
): string {
  // Sort RAW, escape after — deliberately in that order. Sorting the escaped
  // forms orders `["a|", "ab"]` differently from the same array sorted raw, so
  // `PlanConflict.blockUids` (which callers sort raw) would disagree with the
  // order encoded in the id, and every caller would have to re-derive the
  // canonical order differently. Escaping is injective per element and the
  // separator cannot survive it, so the join is unambiguous either way; only the
  // ordering differs, and matching the caller's is the useful choice.
  const parts = [...blockUids].sort().map((u) =>
    // `%` BEFORE `|`, or a uid holding a literal `%7C` would decode into a
    // separator and reopen the collision one level down.
    u.replaceAll("%", "%25").replaceAll(PLAN_CONFLICT_UID_SEPARATOR, "%7C"),
  );
  return `${kind}:${parts.join(PLAN_CONFLICT_UID_SEPARATOR)}`;
}

export const PlanConflict = z.object({
  /** Built by {@link planConflictId}. Stable across regenerations of the same
   *  day AND across days for a recurring clash, so a decision taken once keeps
   *  matching instead of re-asking every morning. */
  id: z.string(),
  kind: PlanConflictKind,
  /** The clashing blocks' uids, SORTED — identity must not depend on the order
   *  the placer happened to emit them in. */
  blockUids: z.array(z.string()).min(2),
  /**
   * The overlapping span in WAKE-UNFOLDED minutes from midnight of the plan's
   * date: a day that runs past midnight keeps counting rather than wrapping, so
   * a night owl's 00:30 reads as 1470, not 30. `overlapEndMin` may therefore
   * exceed 1440, and an end of exactly 1440 means midnight (ends are exclusive).
   *
   * This frame and not clock-minutes, because it is the only one that can
   * express the answer. Every engine consumer of `PlanBlock.end` already
   * un-folds it on the way in (`unfold(minutesOfISO(b.end))` in `resolve-day`,
   * `schedule`, `projects`), and the repo's one overlap helper (`time.ts`
   * `overlaps`) is defined on unfolded minutes — so a detector is necessarily
   * written here. Folding back to 0–1439 before emitting is LOSSY: a 23:00→00:30
   * against 23:45→01:00 overlaps on [1425, 1470], which folds to a start of 1425
   * and an end of 30 — an inverted range that no bound on the individual fields
   * can catch. The renderer folds for display; the data stays lossless.
   *
   * Bounded at 2879 (two days of minutes less one), which no single day's
   * placement can exceed. Use {@link isValidConflictSpan} for the ordering
   * invariant — it is a free predicate rather than a `.refine()` because a
   * refinement on an entity schema makes `.omit()`/`.partial()` throw at module
   * evaluation.
   */
  overlapStartMin: z.number().int().min(0).max(2879),
  overlapEndMin: z.number().int().min(0).max(2879),
});
export type PlanConflict = z.infer<typeof PlanConflict>;

/**
 * Is this conflict's span coherent — a real, non-empty stretch of time?
 *
 * A free predicate, NOT a `.refine()` on {@link PlanConflict}: a refinement on
 * an entity schema makes `.omit()` and `.partial()` throw at module evaluation,
 * which takes the API down at import and is invisible to `tsc`.
 *
 * The failure this catches is an end that was folded back into clock-minutes
 * while its start was not, which reads as an overlap that ends before it begins.
 */
export const isValidConflictSpan = (c: {
  overlapStartMin: number;
  overlapEndMin: number;
}): boolean => c.overlapEndMin > c.overlapStartMin;

export const GeneratedDayPlan = z.object({
  date: z.iso.date(),
  intro: z.string(),
  weather: WeatherSummary.optional(),
  /** Ideal number of distinct activity events for this day (docs/ENERGY_MODEL.md §5). */
  targetEvents: z.number().int().min(1).default(7),
  energyCurve: z.array(EnergyPoint).default([]),
  blocks: z.array(PlanBlock).default([]),
  /** How the 24h split across sleep / obligations / planned personal / free. */
  balance: DayBalance.optional(),
  /** The day against the user's per-cycle quotas (docs/GOALS.md). */
  quota: QuotaReport.optional(),
  /** Human-readable notes from per-day conflict resolution ("wind-down moved…"). */
  conflictNotes: z.array(z.string()).default([]),
  /**
   * Clashes the day could not resolve on its own, awaiting the user's call.
   *
   * Distinct from `conflictNotes` above, which is prose ABOUT repairs the engine
   * already made. This is structured, points at specific blocks, and is
   * deliberately un-repaired.
   *
   * ABSENT MEANS "the conflict pass did not run", NOT "no conflicts". An empty
   * array means it ran and found none. The two are genuinely different — a plan
   * from a path that predates the pass (a cached day, an offline generation
   * before the engine track lands) must not claim a clean bill of health — which
   * is why this is `.optional()` rather than mirroring the `.default([])` on
   * `conflictNotes` directly above. A default would erase that distinction, and
   * would also make the field REQUIRED on the inferred output type, breaking
   * every construction site (CLAUDE.md, foundation wave).
   *
   * So: render nothing when absent, render nothing when empty, and never infer
   * "this day is fine" from either.
   */
  conflicts: z.array(PlanConflict).optional(),
  /** Soft "prefer not to, after this" lines, derived from tonight's sleep. */
  cutoffs: z.array(DayCutoff).default([]),
  /** A one-off wake time the user set for THIS date ("marathon at 5am") —
   *  the curve and markers anchor to it instead of the profile wake. */
  wakeOverride: ClockTime.optional(),
  /** Tomorrow's wake override, when one exists — tonight's bedtime
   *  recommendation back-plans from it (wake − sleep need). */
  nextWakeOverride: ClockTime.optional(),
});
export type GeneratedDayPlan = z.infer<typeof GeneratedDayPlan>;

// ── Recurring schedule + per-day overrides (the iCalendar master/override model) ─

/**
 * A recurring block in a schedule — the master component. `rrule` (an iCalendar
 * RRULE string, e.g. `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`) says which days it
 * recurs; `startLocal`+`durationMin` place it. docs/SCHEDULING.md.
 */
export const RecurringBlock = z.object({
  uid: z.string(),
  title: z.string().min(1),
  kind: TimeKind.default("personal"),
  activityType: ActivityType.default("other"),
  rrule: z.string(),
  startLocal: ClockTime,
  durationMin: z.number().int().min(5).max(1440),
  /** The goal label this block fulfills, if any. */
  goal: z.string().optional(),
  /** Goal category, if this block is a goal — drives the timeline icon. */
  category: GoalCategory.optional(),
  energyRequirement: z.number().min(0).max(1).default(0.3),
  value: z.number().min(0).max(1).default(0.5),
  recommendation: z.string().default(""),
  /** Caffeine this block delivers, mg — carried through to the day's blocks,
   *  where the energy curve reads it (§3b). */
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Nature tags carried from whatever seeded this block (commitment, goal,
   *  pursuit) — the balance lens reads these, the kind stays the budget. */
  natures: z.array(NatureTag).optional(),
  /** How this task sits with the person — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
  /** Ask for a nudge shortly before this block starts. Per-block opt-IN on top
   *  of the `planBlocks` category, which is itself off by default: a blanket
   *  "tell me about every block" is a taskmaster, so the user marks the few
   *  things they actually want a hand remembering. Absent/false = silent. */
  notifyAtStart: z.boolean().optional(),
  /** Minutes of head start for that nudge. Absent = {@link DEFAULT_NOTIFY_LEAD_MIN}. */
  notifyLeadMin: z.number().int().min(0).max(120).optional(),
  /**
   * Which connected calendar(s) seeded this block. Present only on the
   * IN-MEMORY masters synthesized from imported events while a day resolves; a
   * stored recurring master is always Pendi's own, and `ScheduleRepository`
   * strips this on write to keep that true even when a client sends one.
   *
   * It exists on this hop because the engine rebuilds a `RecurringBlock` from an
   * override patch before turning it into a `PlanBlock`, so provenance would
   * otherwise be dropped in the middle of the chain.
   *
   * `toPlanBlock` reads it and both of its callers set it — the `add` path from
   * the patch, the recurring path from the merged master. Neither spreads, so a
   * new field-by-field construction has to name `origin` or it will drop it in
   * silence; the field is optional at every hop, so `tsc` will not object.
   */
  origin: BlockOrigin.optional(),
});
export type RecurringBlock = z.infer<typeof RecurringBlock>;

/**
 * A schedule version. Append-only and time-versioned: past schedules are
 * immutable. A day resolves to the highest-`priority` version whose
 * [validFrom, validUntil] covers it (base = priority 0, open-ended; a temporary
 * change is a higher-priority bounded version that reverts afterward).
 */
export const ScheduleVersion = z.object({
  id: z.string(),
  priority: z.number().int().default(0),
  validFrom: z.iso.date(),
  validUntil: z.iso.date().nullable().default(null),
  blocks: z.array(RecurringBlock).default([]),
  source: z.enum(["profile", "user", "llm"]).default("profile"),
  createdAt: z.iso.datetime(),
});
export type ScheduleVersion = z.infer<typeof ScheduleVersion>;

/** The fields a per-day override may change on a block (for `modify`/`add`). */
export const OverridePatch = z
  .object({
    title: z.string(),
    startLocal: ClockTime,
    durationMin: z.number().int().min(5).max(1440),
    kind: TimeKind,
    activityType: ActivityType,
    recommendation: z.string(),
    goal: z.string(),
    category: GoalCategory,
    energy: EnergyLevel,
    /** `null` is a transient CLEAR marker in requests ("unmark it") — the
     *  server merges, strips nulls, and never persists one. */
    outcome: z.enum(["success", "fail"]).nullable(),
    /** Nature tags for one-off adds / relabels — the balance lenses read
     *  these (a funeral add is social+obligation; a watch party adds
     *  leisure). */
    natures: z.array(NatureTag),
    /** How the task sits with them (`null` clears back to neutral). */
    appeal: TaskAppeal.nullable(),
    /** Per-block nudge opt-in for THIS day (see `RecurringBlock.notifyAtStart`).
     *  Setting it on a `modify` marks just today's instance, leaving the
     *  recurring master silent — "remind me about today's dentist" without
     *  signing up for every Tuesday. */
    notifyAtStart: z.boolean(),
    /** Minutes of head start for that nudge. */
    notifyLeadMin: z.number().int().min(0).max(120),
    /**
     * Which connected calendar(s) an imported event came from. Set only on the
     * IN-MEMORY `add` overrides the importer synthesizes; `OverrideRepository`
     * strips it on write, because a row the user saved is theirs by definition
     * and a stored calendar name would outlive the source being renamed or
     * deleted.
     *
     * This is the choke point — every external event becomes a block through an
     * `OverridePatch` — so without it here provenance cannot reach the timeline
     * at all. `externalEventAnchors` mints it (one entry per calendar that
     * delivered the meeting) and the engine's `add` path carries it onto the
     * block. See `RecurringBlock.origin` for the hop in between.
     */
    origin: BlockOrigin,
  })
  .partial();
export type OverridePatch = z.infer<typeof OverridePatch>;

/**
 * A standalone per-day adjustment over the resolved schedule — does NOT create a
 * schedule version. `exclude` → EXDATE (skip), `modify` → RECURRENCE-ID override,
 * `add` → a one-off event that day. Written by the user or the LLM anomaly layer.
 */
export const DayOverride = z.object({
  id: z.string(),
  date: z.iso.date(),
  uid: z.string(),
  op: z.enum(["modify", "exclude", "add"]),
  patch: OverridePatch.optional(),
  source: z.enum(["user", "llm"]).default("user"),
  createdAt: z.iso.datetime(),
});
export type DayOverride = z.infer<typeof DayOverride>;

/**
 * What the user decided about a clash. All three are PERMANENT — they are
 * statements about the pair, not about one date, so a recurring clash stops
 * asking after the first answer.
 *
 * "Hide this one just for today" is deliberately NOT here: that is an ordinary
 * `exclude` override and already exists. Keeping it out means this table never
 * becomes a second, parallel way to change a day.
 */
export const PlanConflictResolution = z.enum([
  /** Keep both, stop flagging it. The user looked and decided the overlap is
   *  fine — two things they intend to do at once, or one they will sort out
   *  in the moment. */
  "accepted",
  /** These two imported events ARE the same real meeting. Future generations
   *  fold them into one block carrying both sources. */
  "merged",
  /** They look alike but are genuinely different meetings. Never ask again. */
  "distinct",
]);
export type PlanConflictResolution = z.infer<typeof PlanConflictResolution>;

/**
 * A user's standing answer to one clash.
 *
 * `key` IS the identity — it is the {@link PlanConflict.id} being answered, and
 * the record is stored under `[user, key]`. There is deliberately no separate
 * `id`: a second field carrying the same value is one more thing every writer
 * has to remember to keep in sync, and nothing here needs a surrogate.
 */
export const PlanConflictDecision = z.object({
  /** The {@link PlanConflict.id} this answers — unique per user. */
  key: z.string().min(1),
  resolution: PlanConflictResolution,
  createdAt: z.iso.datetime(),
});
export type PlanConflictDecision = z.infer<typeof PlanConflictDecision>;

/**
 * Input to record a decision (server assigns id + createdAt).
 *
 * The shared contract between the resolution sheet and its LLM tool: both send
 * exactly this, so the manual path and the assisted path cannot drift ("AI is a
 * feature, never a gate" — every tool maps 1:1 to a form the user can drive
 * themselves).
 */
export const SavePlanConflictDecisionRequest = z.object({
  key: z.string().min(1),
  resolution: PlanConflictResolution,
});
export type SavePlanConflictDecisionRequest = z.infer<
  typeof SavePlanConflictDecisionRequest
>;

/** Input to append a schedule version (server assigns id + createdAt). */
export const ScheduleUpdateRequest = z.object({
  blocks: z.array(RecurringBlock).default([]),
  validFrom: z.iso.date().optional(),
  validUntil: z.iso.date().nullable().optional(),
  priority: z.number().int().optional(),
  source: z.enum(["profile", "user", "llm"]).default("user"),
});
export type ScheduleUpdateRequest = z.infer<typeof ScheduleUpdateRequest>;

/** Input to save a per-day override (server assigns id + createdAt). */
export const SaveOverrideRequest = z.object({
  date: z.iso.date(),
  uid: z.string(),
  op: z.enum(["modify", "exclude", "add"]),
  patch: OverridePatch.optional(),
});
export type SaveOverrideRequest = z.infer<typeof SaveOverrideRequest>;

/** Request body for generating/resolving a single day. */
export const GenerateDayPlanRequest = z.object({
  profile: OnboardingProfile,
  date: z.iso.date(),
  /** Force a fresh AI copy-rewrite instead of serving the cached one. */
  refresh: z.boolean().default(false),
  /** false → deterministic plan only (fast, zero AI credits) — used by the
   *  web after manual edits; the AI polish happens on explicit re-tune. */
  refine: z.boolean().default(true),
  /** Compact device-health summary (native mobile) — shapes the energy
   *  curve for this request only; never persisted server-side. */
  health: HealthSnapshot.optional(),
  /** Minutes since the user's local midnight, sent ONLY when `date` is their
   *  current day — floors engine-suggested placements so a regeneration never
   *  plants a suggestion before now (engine `ExpandOptions.nowMin`). */
  nowMin: z.number().int().min(0).max(1439).optional(),
});
export type GenerateDayPlanRequest = z.infer<typeof GenerateDayPlanRequest>;

/** Ask whether a manual edit warrants an AI re-tune of the day. */
export const AssessPlanRequest = z.object({
  date: z.iso.date(),
  /** Human summary of what changed ("Moved \"Reading\" to 14:00"). */
  change: z.string().min(1).max(300),
});
export type AssessPlanRequest = z.infer<typeof AssessPlanRequest>;

export const AssessPlanResponse = z.object({
  recommend: z.boolean(),
  /** One short line shown in the prompt-toast. */
  reason: z.string().default(""),
  aiAvailable: z.boolean(),
});
export type AssessPlanResponse = z.infer<typeof AssessPlanResponse>;
