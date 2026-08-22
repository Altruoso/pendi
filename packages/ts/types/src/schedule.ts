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

export const PlanConflictKind = z.enum([
  /** Two things Pendi may NOT move sit on the same minutes, so only the user
   *  can settle it. */
  "double_booked",
  /** Two imported events that look like one real meeting but whose foreign
   *  UIDs differ, so nothing could merge them automatically. */
  "suspected_duplicate",
]);
export type PlanConflictKind = z.infer<typeof PlanConflictKind>;

/**
 * Separator between the uids in a {@link PlanConflict.id}.
 *
 * Pinned because that id becomes the PERSISTED `plan_conflict_decision.key`:
 * changing it after release orphans every decision a user has ever made. Uids
 * are bare strings a CLIENT supplies, so one holding a literal `|` would make
 * `["a|b", "c"]` and `["a", "b|c"]` the same id — one stored decision silently
 * answering two clashes. Always build ids with {@link planConflictId}.
 */
export const PLAN_CONFLICT_UID_SEPARATOR = "|";

/** The canonical {@link PlanConflict.id}. One implementation, because the value
 *  is persisted: two call sites deriving it independently is how a single clash
 *  ends up with two keys. */
export function planConflictId(
  kind: PlanConflictKind,
  blockUids: readonly string[],
): string {
  // Sort RAW, escape after: sorting the escaped forms orders `["a|", "ab"]`
  // differently from the same array sorted raw, and `PlanConflict.blockUids` is
  // sorted raw by its callers.
  const parts = [...blockUids].sort().map((u) =>
    // `%` BEFORE `|`, or a uid holding a literal `%7C` would decode into a
    // separator and reopen the collision one level down.
    u.replaceAll("%", "%25").replaceAll(PLAN_CONFLICT_UID_SEPARATOR, "%7C"),
  );
  return `${kind}:${parts.join(PLAN_CONFLICT_UID_SEPARATOR)}`;
}

/**
 * A clash the day cannot resolve on its own — SEMANTICS, not layout. Overlapping
 * blocks are a supported rendering; this says the two genuinely fight, and it is
 * deliberately not a repair instruction.
 */
export const PlanConflict = z.object({
  /** Built by {@link planConflictId}. Stable across regenerations of a day AND
   *  across days for a recurring clash, so one answer keeps matching. */
  id: z.string(),
  kind: PlanConflictKind,
  /** SORTED — identity must not depend on the order blocks were emitted in. */
  blockUids: z.array(z.string()).min(2),
  /**
   * The overlapping span in WAKE-UNFOLDED minutes from midnight of the plan's
   * date: a day running past midnight keeps counting rather than wrapping, so a
   * night owl's 00:30 reads as 1470. Ends are exclusive, so 1440 means midnight,
   * and the bound is 2879 rather than 1439.
   *
   * Folding back to 0–1439 before emitting is LOSSY: 23:00→00:30 against
   * 23:45→01:00 overlaps on [1425, 1470], which folds to an inverted 1425→30 that
   * no per-field bound can catch. Fold for display only; check the ordering with
   * {@link isValidConflictSpan}.
   */
  overlapStartMin: z.number().int().min(0).max(2879),
  overlapEndMin: z.number().int().min(0).max(2879),
});
export type PlanConflict = z.infer<typeof PlanConflict>;

/**
 * Whether the span is a real, non-empty stretch — the check that catches an end
 * folded back into clock-minutes while its start was not.
 *
 * A free predicate, NOT a `.refine()` on {@link PlanConflict}: a refinement on
 * an entity schema makes `.omit()` and `.partial()` throw at module evaluation,
 * which takes the API down at import and is invisible to `tsc`.
 */
export const isValidConflictSpan = (c: {
  overlapStartMin: number;
  overlapEndMin: number;
}): boolean => c.overlapEndMin > c.overlapStartMin;

export const GeneratedDayPlan = z.object({
  date: z.iso.date(),
  intro: z.string(),
  weather: WeatherSummary.optional(),
  /** Ideal number of distinct activity events (docs/ENERGY_MODEL.md §5). */
  targetEvents: z.number().int().min(1).default(7),
  energyCurve: z.array(EnergyPoint).default([]),
  blocks: z.array(PlanBlock).default([]),
  balance: DayBalance.optional(),
  quota: QuotaReport.optional(),
  /** Prose ABOUT repairs the engine already made, unlike `conflicts` below. */
  conflictNotes: z.array(z.string()).default([]),
  /**
   * Clashes the day could not resolve, awaiting the user's call — structured
   * and deliberately un-repaired.
   *
   * **ABSENT MEANS "the conflict pass did not run", NOT "no conflicts"**; an
   * empty array means it ran and found none. That is why this is `.optional()`
   * rather than `.default([])`: a cached or offline day must not claim a clean
   * bill of health it never earned.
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

/**
 * The master component of the recurring schedule. `rrule` is an iCalendar RRULE
 * string (`FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`). docs/SCHEDULING.md.
 */
export const RecurringBlock = z.object({
  uid: z.string(),
  title: z.string().min(1),
  kind: TimeKind.default("personal"),
  activityType: ActivityType.default("other"),
  rrule: z.string(),
  startLocal: ClockTime,
  durationMin: z.number().int().min(5).max(1440),
  /** The goal LABEL this block fulfills, if any. */
  goal: z.string().optional(),
  category: GoalCategory.optional(),
  energyRequirement: z.number().min(0).max(1).default(0.3),
  value: z.number().min(0).max(1).default(0.5),
  recommendation: z.string().default(""),
  /** Milligrams the block delivers, which the energy curve reads downstream. */
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Carried from whatever seeded the block. The balance LENS reads these; the
   *  `kind` stays the budget. */
  natures: z.array(NatureTag).optional(),
  appeal: TaskAppeal.optional(),
  /** Opt-IN, and only on top of the `planBlocks` notification category, which is
   *  itself off by default. Absent/false = silent. */
  notifyAtStart: z.boolean().optional(),
  /** Absent = `DEFAULT_NOTIFY_LEAD_MIN` (plans.ts). */
  notifyLeadMin: z.number().int().min(0).max(120).optional(),
  /**
   * Which connected calendar(s) seeded this block. Present only on the IN-MEMORY
   * masters synthesized from imported events while a day resolves — a stored
   * recurring master is always Pendi's own, and `ScheduleRepository` strips this
   * on write even when a client sends one.
   */
  origin: BlockOrigin.optional(),
});
export type RecurringBlock = z.infer<typeof RecurringBlock>;

/**
 * Append-only and time-versioned: past schedules are immutable. A day resolves
 * to the highest-`priority` version whose [validFrom, validUntil] covers it, so
 * a temporary change is a bounded higher-priority version that lapses of its own
 * accord rather than something anybody has to undo.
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
    natures: z.array(NatureTag),
    /** `null` clears back to neutral. */
    appeal: TaskAppeal.nullable(),
    /** Marks THIS day's instance only, leaving the recurring master silent. */
    notifyAtStart: z.boolean(),
    notifyLeadMin: z.number().int().min(0).max(120),
    /**
     * Which connected calendar(s) an imported event came from. Set only on the
     * IN-MEMORY `add` overrides the importer synthesizes; `OverrideRepository`
     * strips it on write, because a stored calendar name would outlive the
     * source being renamed or deleted.
     */
    origin: BlockOrigin,
  })
  .partial();
export type OverridePatch = z.infer<typeof OverridePatch>;

/**
 * A per-day adjustment over the resolved schedule that does NOT create a
 * schedule version. `exclude` → EXDATE, `modify` → RECURRENCE-ID override,
 * `add` → a one-off event that day.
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
 * What the user decided about a clash. All three are PERMANENT — statements
 * about the pair, not about one date.
 *
 * "Hide this one just for today" is deliberately NOT here: that is an ordinary
 * `exclude` override, and keeping it out stops this becoming a second, parallel
 * way to change a day.
 */
export const PlanConflictResolution = z.enum([
  /** Keep both, stop flagging it. */
  "accepted",
  /** The two imported events ARE one meeting; later generations fold them into
   *  a single block carrying both sources. */
  "merged",
  /** They look alike but are different meetings. */
  "distinct",
]);
export type PlanConflictResolution = z.infer<typeof PlanConflictResolution>;

/** A user's standing answer to one clash. `key` IS the identity — there is
 *  deliberately no surrogate `id` — and the row is stored under `[user, key]`. */
export const PlanConflictDecision = z.object({
  /** The {@link PlanConflict.id} this answers. Unique per user. */
  key: z.string().min(1),
  resolution: PlanConflictResolution,
  createdAt: z.iso.datetime(),
});
export type PlanConflictDecision = z.infer<typeof PlanConflictDecision>;

/** The one shape the resolution sheet and its LLM tool both send. */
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

export const GenerateDayPlanRequest = z.object({
  profile: OnboardingProfile,
  date: z.iso.date(),
  /** Force a fresh AI copy-rewrite instead of serving the cached one. */
  refresh: z.boolean().default(false),
  /** false → the deterministic plan alone, spending no AI credits. */
  refine: z.boolean().default(true),
  /** Shapes the energy curve for THIS request only; never persisted. */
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
