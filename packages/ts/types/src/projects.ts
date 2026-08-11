// Multi-step, deadline-driven projects: steps, cadence, health, and every
// DTO that edits them.

import { z } from "zod";
import { NatureTags, TaskAppeal, Weekday } from "./core.js";

/* ── Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md) ──────
 * The structured sibling of pursuits: a goal decomposed into ordered steps with
 * dependencies, three-point effort, and a deadline the deterministic engine
 * schedules toward. Fully useful with zero AI keys; AI only prefills the same
 * editable forms. Group projects (members, assignment) are a hosted-only layer
 * on the same entities. */

/** Lifecycle of a project (mirrors PursuitStatus). */
export const ProjectStatus = z.enum(["active", "done", "shelved"]);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

/** Lifecycle of one step. "Blocked" is DERIVED from `dependsOn`, never stored. */
export const ProjectStepStatus = z.enum(["todo", "in-progress", "done"]);
export type ProjectStepStatus = z.infer<typeof ProjectStepStatus>;

/** One logged-effort event. Corrections are just negative deltas. */
export const ProjectLogEntry = z.object({
  at: z.iso.datetime(),
  /** Which step the minutes landed on (absent for project-level notes). */
  stepId: z.string().optional(),
  /** Signed logged minutes. */
  deltaMin: z.number(),
  note: z.string().max(200).optional(),
  source: z.enum(["user", "llm"]).default("user"),
});
export type ProjectLogEntry = z.infer<typeof ProjectLogEntry>;

/** PERT three-point effort in minutes (most-likely / optimistic / pessimistic).
 *  Absent → engine default (PROJECT_TUNING). Shared by the step entity and its
 *  create variants; the update variant nulls a field to clear it. The 80-hour
 *  cap is the WBS "8/80" work-package ceiling — bigger than that, break it
 *  down. docs/PROJECTS.md § "Effort: PERT three-point, honestly synthesized". */
const pertEffortOptional = {
  estimateMin: z.number().int().min(5).max(4800).optional(),
  optimisticMin: z.number().int().min(5).max(4800).optional(),
  pessimisticMin: z.number().int().min(5).max(9600).optional(),
};
const pertEffortNullable = {
  estimateMin: z.number().int().min(5).max(4800).nullable(),
  optimisticMin: z.number().int().min(5).max(4800).nullable(),
  pessimisticMin: z.number().int().min(5).max(9600).nullable(),
};

/**
 * How a cadence comes round — recurring project work that never becomes a
 * {@link ProjectStep}, because a step is a finite effort bucket and all four of
 * the scheduling formulas assume it. A cadence is a standing charge on capacity
 * instead (docs/PROJECTS.md § Cadences).
 *
 * The three forms are ordered deliberately, and **the form that builds a
 * cadence must preselect `volume`**: a discriminated union has no first-arm
 * default, so left to a component's judgment the one defaulting decision the
 * evidence asked us to spend gets made by omission
 * (docs/WELLBEING_EVIDENCE.md §8.3).
 */
export const ProjectCadenceRecurrence = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("volume"),
      /** Minutes to spend across each period, days unassigned. */
      minutesPerPeriod: z.number().int().min(5).max(175_200),
      /** Length of the period in days (14 = "every fortnight"). */
      periodDays: z.number().int().min(1).max(365),
    })
    /**
     * The volume must fit the period, or a one-day period carries a week of
     * minutes and `capacityFill` spins to its 10,000-day guard on a remaining
     * total that never decreases. The bound is per-day realism, not the daily
     * budget — someone may legitimately front-load a fortnight.
     *
     * `.refine()` sits on the ARM, which keeps the outer `ProjectCadence` a
     * plain object that `.omit()` and `.partial()` can still slice.
     */
    .refine((r) => r.minutesPerPeriod <= r.periodDays * 1440, {
      message: "That is more time than the period holds.",
      path: ["minutesPerPeriod"],
    }),
  z.object({
    kind: z.literal("weekdays"),
    days: z.array(Weekday).min(1),
    minutesPerOccurrence: z.number().int().min(5).max(1440),
  }),
  z.object({
    kind: z.literal("interval"),
    everyNDays: z.number().int().min(1).max(365),
    minutesPerOccurrence: z.number().int().min(5).max(1440),
  }),
]);
export type ProjectCadenceRecurrence = z.infer<typeof ProjectCadenceRecurrence>;

export const ProjectCadence = z.object({
  id: z.string(),
  /**
   * Persisted rows MUST also carry `user`, and the purge deletes by it. `user`
   * is not auto-stamped — each repository passes it by hand — so a cadence
   * table written from this schema alone would omit it, and then
   * `DELETE project_cadence WHERE user = $uid` matches NOTHING: every cadence
   * survives account deletion, carrying whatever the person typed in `title`.
   * The narrower orphan-by-parent-deletion version of that bug was proven
   * against the dev database and was unrecoverable by any repair path.
   * `project_step` carries both columns for exactly this reason.
   */
  projectId: z.string(),
  title: z.string().min(1).max(160),
  /** How often it comes round. A discriminated union rather than a pair of
   *  optional fields, so "both at once" and "neither" are unrepresentable
   *  instead of merely discouraged — and so this schema stays a plain object
   *  that `.partial()` / `.omit()` can derive request DTOs from. */
  recurrence: ProjectCadenceRecurrence,
  /** Defaults to the project's own life. An explicit window ends the cadence
   *  without ending the project ("invites go out until launch"). */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** Soft off-switch; keeps the history, stops the charge.
   *
   *  The charge also follows the project: a cadence contributes nothing on a
   *  project that is not `active`. A standing Monday block on something the
   *  person has quietly stopped is a re-engagement artefact, and those are
   *  the one nudge the evidence asks us not to build
   *  (docs/WELLBEING_EVIDENCE.md §4.5). */
  archived: z.boolean().default(false),
  createdAt: z.iso.datetime(),
});
export type ProjectCadence = z.infer<typeof ProjectCadence>;

/** Create/update contract for a cadence. `projectId` stays required on create
 *  (a cadence has no meaning without its project) and is absent from the
 *  update shape — moving recurring work between projects is a new cadence, not
 *  an edit. Callers must additionally check {@link cadenceWindowOk}, which
 *  cannot live on the schema without breaking this derivation. */
export const CreateProjectCadenceRequest = ProjectCadence.omit({
  id: true,
  createdAt: true,
  archived: true,
});
export type CreateProjectCadenceRequest = z.infer<
  typeof CreateProjectCadenceRequest
>;

export const UpdateProjectCadenceRequest = CreateProjectCadenceRequest.omit({
  projectId: true,
})
  .partial()
  .extend({
    archived: z.boolean().optional(),
    /**
     * Nullable, not merely optional, because the repository MERGEs: absent
     * keeps the stored value, so a cleared window would silently come back.
     * `null` is the one representable erase — written as NULL and stripped by
     * `plain()` on read, so it parses as absent again. A manual path that can
     * set a field and never unset it is incomplete, and `AI.md` requires the
     * manual path to be whole.
     */
    from: z.iso.date().nullable().optional(),
    to: z.iso.date().nullable().optional(),
  });
export type UpdateProjectCadenceRequest = z.infer<
  typeof UpdateProjectCadenceRequest
>;

/**
 * True when a cadence's optional window is coherent.
 *
 * Deliberately a predicate rather than a `.refine()`/`.check()` on the schema
 * above: both make `.omit()` and `.partial()` THROW at module evaluation, which
 * would take the API down at import time, invisibly to `tsc`. Request schemas
 * apply this; the entity stays plain so it can be sliced.
 */
export function cadenceWindowOk(c: {
  from?: string | null;
  to?: string | null;
}): boolean {
  // A window with an open end cannot be inverted, so the falsy test covers
  // "never set" and "just erased" alike. Callers pass the MERGED result: a
  // patch touching one edge can still invert the other, which is stored.
  return !(c.from && c.to && c.to < c.from);
}

/** One step of a project — its own row: individually reorderable, dependency-
 *  linked, and assignable in group projects. Effort is the PERT three-point
 *  below. */
export const ProjectStep = z
  .object({
    id: z.string(),
    projectId: z.string(),
    title: z.string().min(1).max(160),
    note: z.string().max(500).optional(),
    /** Manual ordering (drag). Topology still wins: a step never schedules
     *  before everything in `dependsOn` is done. */
    order: z.number().int().min(0).default(0),
    /** Step ids that must finish first — a DAG; cycles are rejected at the door. */
    dependsOn: z.array(z.string()).default([]),
    /** The user's desired finish for this step — scheduling honesty, not a whip. */
    targetDate: z.iso.date().optional(),
    /** Start no earlier than this date (the classic SNET constraint) — what
     *  dragging a bar on the timeline writes. The fill and the group
     *  allocation both wait for it; dependencies still apply on top. */
    notBefore: z.iso.date().optional(),
    /** Per-day minute pins — "on THIS date, exactly N minutes on this step"
     *  (0 = a rest day for it). Tapping a day cell on the timeline writes
     *  these; the fill and the group walk honor them, auto-filling the rest
     *  of the effort around them. */
    dayBudgets: z
      .record(z.iso.date(), z.number().int().min(0).max(1440))
      .optional(),
    /** Declared BREAK periods (inclusive date ranges): stepping away from
     *  this step for a stretch and coming back. Absolute — the fill and the
     *  group walk assign literally ZERO minutes inside a break (a pin on a
     *  break day neither lands nor reserves effort); everything reflows
     *  around it on the next read. Written from the timeline's bar menu. */
    breaks: z
      .array(z.object({ from: z.iso.date(), to: z.iso.date() }))
      .max(50)
      .optional(),
    /** How this step sits with them — see {@link TaskAppeal}. `dread` widens
     *  the synthesized risk leg (pooling into the buffer, never the dates);
     *  `love` marks it hyperfocus-prone for the sticky dial. */
    appeal: TaskAppeal.optional(),
    /** Consent on delegation: an assignment someone ELSE made starts
     *  `proposed` and counts as nobody's work until the delegate accepts
     *  (absent = accepted, covering self-pickup and legacy rows). */
    assigneeStatus: z.enum(["proposed", "accepted"]).optional(),
    status: ProjectStepStatus.default("todo"),
    /** Minutes actually logged against this step. */
    loggedMin: z.number().min(0).default(0),
    /** (Hosted group projects) the member this step is assigned to. */
    assignee: z.string().optional(),
    /** Who proposed the hand-off. Assignment is collaborative (any member may
     *  hand a step to another), so the person waiting on the answer is not
     *  necessarily the owner. Absent on legacy rows and on self-pickup, where
     *  the project owner is the sensible fallback. */
    assignedBy: z.string().optional(),
    /** (Hosted group projects) skill tag this step wants ("design", "code"…). */
    requiredSkill: z.string().max(40).optional(),
    createdAt: z.iso.datetime(),
    completedAt: z.iso.datetime().optional(),
  })
  .extend(pertEffortOptional);
export type ProjectStep = z.infer<typeof ProjectStep>;

/** WHEN a paired project's sessions run relative to the commitment that holds
 *  them. `during` carves them out of the commitment's own span — the report
 *  written at work belongs to work's hours, not the evening. `around` keeps the
 *  pairing as context and calendar only, placing sessions in free time — the lab
 *  writeup for a 9am lecture is the class's work, but it cannot happen in class.
 *  Absent → derived from the commitment's type (see `defaultPairTiming`), never
 *  assumed here; the user's explicit pick always wins. */
export const ProjectPairTiming = z.enum(["during", "around"]);
export type ProjectPairTiming = z.infer<typeof ProjectPairTiming>;

/** A project's pairing to one of the user's commitments. Keyed by the
 *  commitment's own `id`, so renaming or reordering commitments never breaks
 *  the link, and a DELETED commitment simply degrades the project to unpaired
 *  (the engine resolves leniently) rather than erroring. */
export const ProjectCommitmentPairing = z.object({
  id: z.string(),
  timing: ProjectPairTiming.optional(),
});
export type ProjectCommitmentPairing = z.infer<typeof ProjectCommitmentPairing>;

export const Project = z.object({
  id: z.string(),
  title: z.string().min(1).max(120),
  /** What it is and why it matters — context the AI reads for decomposition. */
  description: z.string().max(1000).optional(),
  /** The deadline the schedule works back from. Absent → paced, not deadlined. */
  targetDate: z.iso.date().optional(),
  status: ProjectStatus.default("active"),
  /** The commitment this project belongs to (the work project that is part of
   *  the job, the coursework that is part of the class). Absent → a personal
   *  project, drawing on free time exactly as before. Drives BOTH the capacity
   *  calendar (the days the commitment actually runs) and, for `during`
   *  pairings, the window its sessions are placed into. */
  commitment: ProjectCommitmentPairing.optional(),
  /**
   * The recurring profile Goal (by label) this project is a kind of — "Digital
   * art" for a drawing project. It is what lets sessions prefer to sit INSIDE
   * that goal's own block instead of landing in the first free gap of the day
   * (docs/PROJECTS.md § "What a project is a kind of").
   *
   * By label, not id, mirroring `Pursuit.linkedGoalLabel` (pursuits.ts): a
   * label matching no goal degrades to "no link" — a hint, never an invariant.
   * ALWAYS the user's own statement, never inferred, because two people mean
   * different things by a "drawing" project and guessing relocates their work.
   */
  linkedGoalLabel: z.string().max(80).optional(),
  /** WHOSE time sessions draw from. Default obligation — deadline-driven work
   *  under the obligated ceiling; a passion project can re-tag itself. */
  nature: NatureTags.default(["obligation"]),
  /** Per-cycle minutes the user gives this project (the "x hours a day").
   *  Absent → the engine derives a share of free capacity. */
  dailyBudgetMin: z.number().int().min(15).max(480).optional(),
  /** Which weekdays get sessions. Absent → every day has room. */
  workingDays: z.array(Weekday).optional(),
  sortOrder: z.number().int().min(0).optional(),
  log: z.array(ProjectLogEntry).default([]),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Project = z.infer<typeof Project>;

/** Inline step at project creation — deps reference positions in the same
 *  array (`dependsOnIndex`), mapped to real ids server-side. */
export const CreateProjectStepInline = z
  .object({
    title: z.string().min(1).max(160),
    note: z.string().max(500).optional(),
    targetDate: z.iso.date().optional(),
    appeal: TaskAppeal.optional(),
    requiredSkill: z.string().max(40).optional(),
    dependsOnIndex: z.array(z.number().int().min(0)).max(20).default([]),
  })
  .extend(pertEffortOptional);
export type CreateProjectStepInline = z.infer<typeof CreateProjectStepInline>;

export const CreateProjectRequest = z
  .object({
    title: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    targetDate: z.iso.date().optional(),
    nature: NatureTags.optional(),
    dailyBudgetMin: z.number().int().min(15).max(480).optional(),
    workingDays: z.array(Weekday).optional(),
    /** Pair to a commitment. The id is validated against the user's own
     *  commitments server-side; an unknown id is rejected at the door. */
    commitment: ProjectCommitmentPairing.optional(),
    /** The recurring goal this project is a kind of — see
     *  {@link Project.linkedGoalLabel}. Same field on the manual form and on
     *  the LLM tool, 1:1, so the two paths cannot drift. */
    linkedGoalLabel: z.string().max(80).optional(),
    /** Steps created with the project (the decomposition form / WBS prefill). */
    steps: z.array(CreateProjectStepInline).max(50).default([]),
  })
  .refine(
    (r) => r.steps.every((s, i) => s.dependsOnIndex.every((d) => d < i)),
    { message: "A step can only depend on steps listed before it." },
  );
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

export const UpdateProjectRequest = z
  .object({
    title: z.string().min(1).max(120),
    description: z.string().max(1000).nullable(),
    targetDate: z.iso.date().nullable(),
    nature: NatureTags,
    dailyBudgetMin: z.number().int().min(15).max(480).nullable(),
    workingDays: z.array(Weekday).nullable(),
    /** `null` unpairs — the project goes back to drawing on free time. */
    commitment: ProjectCommitmentPairing.nullable(),
    /** `null` unlinks — sessions stop preferring the goal's block and place
     *  in free time exactly as an unlinked project does. Nullable for the
     *  reason every clearable field here is: the update is a merge, so an
     *  omitted key keeps the stored label and there would be no way back. */
    linkedGoalLabel: z.string().max(80).nullable(),
    status: ProjectStatus,
  })
  .partial();
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequest>;

export const CreateProjectStepRequest = z
  .object({
    title: z.string().min(1).max(160),
    note: z.string().max(500).optional(),
    /** Ids of EXISTING steps this one waits on. */
    dependsOn: z.array(z.string()).max(20).default([]),
    targetDate: z.iso.date().optional(),
    notBefore: z.iso.date().optional(),
    appeal: TaskAppeal.optional(),
    requiredSkill: z.string().max(40).optional(),
    order: z.number().int().min(0).optional(),
  })
  .extend(pertEffortOptional);
export type CreateProjectStepRequest = z.infer<typeof CreateProjectStepRequest>;

export const UpdateProjectStepRequest = z
  .object({
    title: z.string().min(1).max(160),
    note: z.string().max(500).nullable(),
    dependsOn: z.array(z.string()).max(20),
    targetDate: z.iso.date().nullable(),
    appeal: TaskAppeal.nullable(),
    notBefore: z.iso.date().nullable(),
    dayBudgets: z
      .record(z.iso.date(), z.number().int().min(0).max(1440))
      .nullable(),
    breaks: z
      .array(z.object({ from: z.iso.date(), to: z.iso.date() }))
      .max(50)
      .nullable(),
    requiredSkill: z.string().max(40).nullable(),
    status: ProjectStepStatus,
    order: z.number().int().min(0),
  })
  .extend(pertEffortNullable)
  .partial();
export type UpdateProjectStepRequest = z.infer<typeof UpdateProjectStepRequest>;

export const ReorderProjectsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderProjectsRequest = z.infer<typeof ReorderProjectsRequest>;

export const ReorderProjectStepsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderProjectStepsRequest = z.infer<
  typeof ReorderProjectStepsRequest
>;

/** Log effort on a step, and/or mark it done. */
export const LogProjectStepRequest = z
  .object({
    deltaMin: z.number().optional(),
    note: z.string().max(200).optional(),
    done: z.boolean().optional(),
  })
  .refine((r) => r.deltaMin != null || r.done != null, {
    message: "Log minutes, mark it done, or both.",
  });
export type LogProjectStepRequest = z.infer<typeof LogProjectStepRequest>;

/** Engine-computed per-step plan (never stored — recomputed like a day plan). */
export const ProjectStepPlan = z.object({
  stepId: z.string(),
  /** PERT expected effort te, minutes. */
  effortMin: z.number(),
  remainingMin: z.number(),
  /** CPM float in days; 0 or less ⇒ critical (GAO-16-89G convention). */
  slackDays: z.number().optional(),
  critical: z.boolean().default(false),
  /** Waiting on unfinished dependencies. */
  blocked: z.boolean().default(false),
  plannedStart: z.iso.date().optional(),
  plannedFinish: z.iso.date().optional(),
  sessions: z
    .array(z.object({ date: z.iso.date(), minutes: z.number().int() }))
    .default([]),
});
export type ProjectStepPlan = z.infer<typeof ProjectStepPlan>;

/** Buffer-burn health (CCPM fever chart). Comfort cues, never alarms. */
export const ProjectHealth = z.enum([
  "ahead",
  "on-track",
  "at-risk",
  "behind",
  "done",
]);
export type ProjectHealth = z.infer<typeof ProjectHealth>;

export const ProjectSchedule = z.object({
  projectId: z.string(),
  steps: z.array(ProjectStepPlan).default([]),
  projectedFinish: z.iso.date().optional(),
  /** Honest range, not false precision (merge bias: the deterministic date is
   *  an optimistic floor — GAO-16-89G; MacCrimmon & Ryavec 1962). */
  finishP50: z.iso.date().optional(),
  finishP85: z.iso.date().optional(),
  totalRemainingMin: z.number().default(0),
  /** Aggregated project buffer, days (CCPM; sized from PERT spread). */
  bufferDays: z.number().default(0),
  /** Buffer consumed vs chain complete — the fever-chart pair. */
  bufferConsumedPct: z.number().default(0),
  chainCompletePct: z.number().default(0),
  health: ProjectHealth.default("on-track"),
  notes: z.array(z.string()).default([]),
});
export type ProjectSchedule = z.infer<typeof ProjectSchedule>;

/** List row: the project plus computed vitals (server/local computed). */
export const ProjectListItem = z.object({
  project: Project,
  stepsTotal: z.number().int().default(0),
  stepsDone: z.number().int().default(0),
  remainingMin: z.number().default(0),
  health: ProjectHealth.default("on-track"),
  projectedFinish: z.iso.date().optional(),
  nextSession: z
    .object({ date: z.iso.date(), minutes: z.number().int() })
    .optional(),
});
export type ProjectListItem = z.infer<typeof ProjectListItem>;

/** Detail payload: entity + steps + the computed schedule. */
export const ProjectDetail = z.object({
  project: Project,
  steps: z.array(ProjectStep).default([]),
  schedule: ProjectSchedule,
});
export type ProjectDetail = z.infer<typeof ProjectDetail>;
