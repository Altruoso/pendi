// Finite, project-based leisure: the pursuit vocabulary, the one ledger for
// pending work that moved, and the Pursuit entity with its DTOs. A pursuit has
// a finish line, unlike a profile Goal (a recurring practice, time-slices.ts)
// or an Amenity (an open-ended setup). docs/GOALS.md.

import { z } from "zod";
import {
  ClockTime,
  NatureTag,
  NatureTags,
  TaskAppeal,
  Weekday,
} from "./core.js";
import { RecoveryAffordance } from "./time-slices.js";

export const PursuitKind = z.enum([
  "finish-game", // a narrative game with a terminal state (never an open-ended title)
  "finish-show", // anime / tv / movie completion
  "finish-book", // book / manga / webtoon / fiction
  "milestone", // quantified non-media target (run a 10k, 20 studio sessions)
  "one-off", // single completable act, no progress scale
  "eternal", // a lifelong practice ("perfect the piano") — no finish line, ever
]);
export type PursuitKind = z.infer<typeof PursuitKind>;

export const PursuitUnit = z.enum([
  "hours",
  "percent",
  "episodes",
  "chapters",
  "pages",
  "sessions",
]);
export type PursuitUnit = z.infer<typeof PursuitUnit>;

/** Where a total came from, which decides whether estimate uncertainty needs
 *  modelling: `catalog` is a known fact (24 episodes) with variance ~0,
 *  `elicited` a guess carrying planning-fallacy error (docs/PROJECTS.md
 *  §Effort), `none` no scale at all. */
export const TotalSource = z.enum(["catalog", "elicited", "none"]);
export type TotalSource = z.infer<typeof TotalSource>;

/** What the pursuit is made of — the axis separating `finish-game` /
 *  `finish-show` / `finish-book`.
 *
 *  May SEED a register the person can flip; it must never DECIDE one at a
 *  placement or presentation site, nor override `Pursuit.nature`. Reading
 *  work-vs-leisure off the activity is forbidden — docs/WELLBEING_EVIDENCE.md
 *  §3. */
export const PursuitMedium = z.enum(["game", "screen", "text", "none"]);
export type PursuitMedium = z.infer<typeof PursuitMedium>;

/**
 * The orthogonal axes {@link PursuitKind} conflates. `kind` stays the wire
 * contract and the default source; read {@link pursuitShapeOf} before branching
 * on these.
 *
 * Deliberately NOT an axis: work vs leisure. That is the person's call, it
 * lives in `Pursuit.nature`, and inferring it from the activity is forbidden
 * (docs/WELLBEING_EVIDENCE.md §3).
 */
export const PursuitShape = z.object({
  /** Is there a finish line at all? */
  terminal: z.boolean(),
  totalSource: TotalSource,
  medium: PursuitMedium,
});
export type PursuitShape = z.infer<typeof PursuitShape>;

/** Every existing row derives its axes from here, so nothing needs migrating.
 *  Three axes reproduce every live `kind` branch; add a fourth only when a real
 *  branch needs it. */
const SHAPE_BY_KIND: Record<PursuitKind, PursuitShape> = {
  "finish-game": { terminal: true, totalSource: "catalog", medium: "game" },
  "finish-show": { terminal: true, totalSource: "catalog", medium: "screen" },
  "finish-book": { terminal: true, totalSource: "catalog", medium: "text" },
  milestone: { terminal: true, totalSource: "elicited", medium: "none" },
  "one-off": { terminal: true, totalSource: "none", medium: "none" },
  eternal: { terminal: false, totalSource: "none", medium: "none" },
};

/**
 * A pursuit's axes: its own `shape` when set, else derived from `kind`.
 *
 * **These axes do NOT yet drive behaviour.** Every engine and API site still
 * branches on `kind`, so an override here is inert until they move. Read this
 * in NEW code; replacing a `kind` branch with it before those sites move
 * together is how a book ends up scheduled as play.
 *
 * Falls back rather than throwing on an unrecognised kind: this runs against
 * on-device rows written by older builds, and a day plan must degrade rather
 * than die mid-render.
 */
export function pursuitShapeOf(p: {
  kind: PursuitKind;
  shape?: PursuitShape;
}): PursuitShape {
  return (
    p.shape ??
    SHAPE_BY_KIND[p.kind] ?? {
      terminal: true,
      totalSource: "none",
      medium: "none",
    }
  );
}

/** Progress toward the finish line. `total` seeds from media metadata at
 *  promote time and stays editable; goal distance is proportional to it
 *  (docs/GOALS.md §Pursuits). */
export const PursuitProgress = z.object({
  unit: PursuitUnit,
  current: z.number().min(0).default(0),
  total: z.number().positive().optional(),
  /** Minutes one unit costs — 60 for hours, `runtimeMin` for episodes. */
  minPerUnit: z.number().positive().optional(),
});
export type PursuitProgress = z.infer<typeof PursuitProgress>;

export const PursuitLogEntry = z.object({
  at: z.iso.datetime(),
  /** Signed delta in `progress.unit` — corrections are just negative logs. */
  delta: z.number(),
  note: z.string().max(200).optional(),
  /** `media-sync` = credited from the watchlist after the user confirmed. */
  source: z.enum(["user", "llm", "media-sync"]).default("user"),
});
export type PursuitLogEntry = z.infer<typeof PursuitLogEntry>;

export const PursuitStatus = z.enum(["active", "done", "shelved"]);
export type PursuitStatus = z.infer<typeof PursuitStatus>;

/** What a progress delta is counted in: the pursuit units, plus the `minutes`
 *  that project work and todos log in. */
export const ProgressUnit = z.enum([...PursuitUnit.options, "minutes"]);
export type ProgressUnit = z.infer<typeof ProgressUnit>;

/** What the progress landed on.
 *
 *  Deliberately no `practice`: a profile `Goal` (time-slices.ts) is keyed by
 *  LABEL with no stable id, so a ledger pointed at one orphans itself the first
 *  time somebody renames it. A practice with a lifetime ledger is an `eternal`
 *  pursuit, already covered here. */
export const ProgressSubjectKind = z.enum([
  "pursuit",
  "project",
  "project-step",
  "todo",
]);
export type ProgressSubjectKind = z.infer<typeof ProgressSubjectKind>;

export const ProgressSubject = z.object({
  kind: ProgressSubjectKind,
  id: z.string(),
});
export type ProgressSubject = z.infer<typeof ProgressSubject>;

/**
 * One explicit recording that a piece of pending work moved — the single shape
 * behind {@link PursuitLogEntry} and `ProjectLogEntry` (projects.ts).
 * Append-only; corrections are negative deltas. docs/GOALS.md §"One ledger"
 * says which store is authoritative.
 */
export const ProgressEvent = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  /** Persisted rows mirror this to a top-level `subjectId` (plus `user`) under
   *  the `progress_event_user_subject` index — the name matters as much as the
   *  columns (see `TimeSlice` in time-slices.ts). This ledger carries no cap,
   *  so a per-subject read MUST hit that index rather than scan a history. */
  subject: ProgressSubject,
  /** Signed delta in `unit`. */
  delta: z.number(),
  /**
   * The subject's own unit — a pursuit's `progress.unit`, or `minutes` for
   * project work and todos.
   *
   * NEVER sum `delta` across events without converting: `hours` and `minutes`
   * both live in this ledger and differ by 60. Use {@link progressMinutes}.
   */
  unit: ProgressUnit,
  note: z.string().max(200).optional(),
  /** `media-sync` = credited from the watchlist after the user confirmed. */
  source: z.enum(["user", "llm", "media-sync"]).default("user"),
});
export type ProgressEvent = z.infer<typeof ProgressEvent>;

/** Recording contract. `at` is optional so a plain "I did this" records now.
 *  There is no update shape by design — the ledger is append-only.
 *
 *  `source` is omitted rather than accepted: provenance is stamped from the
 *  authenticated channel, never taken from the caller, and a caller able to
 *  post `source: "user"` would make docs/GOALS.md's "offered, then confirmed"
 *  promise unauditable. */
export const RecordProgressRequest = ProgressEvent.omit({
  id: true,
  source: true,
}).extend({ at: z.iso.datetime().optional() });
export type RecordProgressRequest = z.infer<typeof RecordProgressRequest>;

/**
 * Minutes a progress delta represents, or `null` when it cannot be known. Pass
 * the subject's `progress.minPerUnit` and episodes/chapters/pages convert too.
 *
 * Null rather than 0 is deliberate: a silent zero under-counts a ledger. Do NOT
 * write `sum += progressMinutes(ev) ?? 0` — use {@link sumProgressMinutes}.
 */
export function progressMinutes(
  ev: { delta: number; unit: ProgressUnit },
  minPerUnit?: number,
): number | null {
  if (ev.unit === "minutes") return ev.delta;
  if (ev.unit === "hours") return ev.delta * 60;
  if (minPerUnit != null && minPerUnit > 0) return ev.delta * minPerUnit;
  return null;
}

/** Total minutes across a run of events, or `null` if ANY of them cannot be
 *  converted. All-or-nothing on purpose: a partial sum is indistinguishable
 *  from a small one. */
export function sumProgressMinutes(
  events: { delta: number; unit: ProgressUnit }[],
  minPerUnit?: number,
): number | null {
  let total = 0;
  for (const ev of events) {
    const mins = progressMinutes(ev, minPerUnit);
    if (mins == null) return null;
    total += mins;
  }
  return total;
}

/**
 * A ledger row with its subject's declared register projected onto it, because
 * the register decides whether a surface may show a number at all
 * (docs/WELLBEING_EVIDENCE.md §4.1) and a bare {@link ProgressEvent} carries
 * only a subject id.
 *
 * Projected at read, never stored: the register lives on the subject and a copy
 * goes stale the moment it is re-tagged.
 */
export const WithRegister = <T extends z.ZodTypeAny>(row: T) =>
  z.object({
    row,
    /** The subject's `nature`. Absent when the subject is gone — a surface
     *  should then show no number rather than guess. */
    natures: z.array(NatureTag).optional(),
  });

export const ProgressEventView = WithRegister(ProgressEvent);
export type ProgressEventView = z.infer<typeof ProgressEventView>;

/** A named clock window — an exam sitting time, a candidate slot. */
export const ExamSlot = z.object({
  label: z.string(),
  start: ClockTime,
  end: ClockTime,
});
export type ExamSlot = z.infer<typeof ExamSlot>;

/**
 * A sitting window as a WRITE accepts it: `ConfirmExamPlanRequest` (todos.ts)
 * picks the real sitting BY `slotLabel`, so an unnamed window is one nobody can
 * confirm.
 *
 * **The bound lives here and NOT on {@link ExamSlot}, deliberately.** Stored
 * rows parse through `ExamSlot`, and the repository DROPS what will not parse —
 * so tightening the entity would make the fix for a vanishing exam itself
 * vanish exams.
 */
export const ExamSlotInput = ExamSlot.extend({
  label: ExamSlot.shape.label.min(1),
});
export type ExamSlotInput = z.infer<typeof ExamSlotInput>;

/**
 * Exam scheduling carried ON the obligation pursuit, because exam plans are
 * server-only while pursuits reach the engine on every path (server AND
 * on-device). The `ExamPlan` (todos.ts) stays the editable source of truth and
 * this mirrors the placement-relevant bits. docs/GOALS.md §"Why practice
 * ROTATES until the slot is confirmed".
 */
export const PursuitExam = z.object({
  /** Candidate sittings; practice rotates across these while `confirmed` is unset. */
  windows: z.array(ExamSlot).min(1),
  cadencePerWeek: z.number().int().min(1).max(7),
  /** When set, these gate practice INSTEAD of the cadence spread. */
  days: z.array(Weekday).min(1).max(7).optional(),
  /** Length of each self-study practice session, minutes. */
  durationMin: z.number().int().min(15).max(480),
  /** Once set, practice locks here and stops rotating. */
  confirmed: ExamSlot.optional(),
});
export type PursuitExam = z.infer<typeof PursuitExam>;

export const Pursuit = z.object({
  id: z.string(),
  title: z.string().min(1).max(120),
  kind: PursuitKind,
  /** The orthogonal axes, when they diverge from what `kind` implies — a
   *  self-set total on a tracked show, a practice that has grown a finish line.
   *  Absent means "exactly what the kind says"; read it through
   *  {@link pursuitShapeOf}, whose docstring says why it is still inert. */
  shape: PursuitShape.optional(),
  /**
   * The long-lived pursuit this one is a deliverable OF — "the third movement
   * by Friday" pointing at "perfect the piano". The child carries the finish
   * line; the parent never gains goal distance, so a lifelong practice can
   * never read "almost done" (docs/WELLBEING_EVIDENCE.md §2).
   *
   * **Exactly one level**: a pursuit with a parent must not itself be a parent
   * or name itself. The repository's to enforce, not this schema's — a
   * refinement here would break the `.omit()`/`.partial()` derivation the
   * request DTOs rely on.
   */
  parentPursuitId: z.string().optional(),
  /** TrackedMedia.id, when promoted from the watch/read/game lists. */
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  /** A `media` library item the user owns, LINKED not moved — unlinking never
   *  deletes it. The wire layer resolves it into `imageUrl` at read, falling
   *  back to provider art if the item is gone, so `imageUrl` survives
   *  underneath. Set only via the cover endpoints. */
  coverItemId: z.string().optional(),
  progress: PursuitProgress,
  targetDate: z.iso.date().optional(),
  exam: PursuitExam.optional(),
  /** Recurring profile `Goal` this pursuit advances, keyed by its LABEL. */
  linkedGoalLabel: z.string().optional(),
  affordances: z.array(RecoveryAffordance).optional(),
  appeal: TaskAppeal.optional(),
  nature: NatureTags.default(["personal"]),
  /** Lower first; unset sinks. */
  sortOrder: z.number().int().min(0).optional(),
  status: PursuitStatus.default("active"),
  /** Oldest→newest; the server caps the tail at 100, so this is not a history. */
  log: z.array(PursuitLogEntry).default([]),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().optional(),
});
export type Pursuit = z.infer<typeof Pursuit>;

export const CreatePursuitRequest = z.object({
  title: z.string().min(1).max(120),
  kind: PursuitKind,
  /** Endowed progress: pass `current > 0` whenever a start is creditable —
   *  a started thing never renders at 0% (Kivetz 2006; Nunes & Drèze 2006). */
  progress: PursuitProgress,
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  targetDate: z.iso.date().optional(),
  /** Set by the exam flow, not the manual pursuit form. */
  exam: PursuitExam.optional(),
  linkedGoalLabel: z.string().optional(),
  parentPursuitId: z.string().optional(),
  affordances: z.array(RecoveryAffordance).optional(),
  appeal: TaskAppeal.optional(),
  nature: z.array(NatureTag).optional(),
});
export type CreatePursuitRequest = z.infer<typeof CreatePursuitRequest>;

/**
 * Patch a pursuit. A merge, so an absent key leaves the stored value and the
 * fields the editor lets somebody EMPTY are nullable (`UpdateTodoRequest` in
 * todos.ts states the family rule).
 *
 * `mediaId` and `imageUrl` are pointedly NOT here: the wire `imageUrl` on an
 * edit is a derived presigned url that must never be written back over the
 * stored art, so covers change through the cover endpoints instead.
 */
export const UpdatePursuitRequest = CreatePursuitRequest.partial().extend({
  status: PursuitStatus.optional(),
  /** `null` drops the finish line; also how an exam plan re-aims its pursuit. */
  targetDate: CreatePursuitRequest.shape.targetDate.nullable(),
  /** `null` unlinks — the pursuit stops preferring the goal's block. */
  linkedGoalLabel: CreatePursuitRequest.shape.linkedGoalLabel.nullable(),
  appeal: CreatePursuitRequest.shape.appeal.nullable(),
});
export type UpdatePursuitRequest = z.infer<typeof UpdatePursuitRequest>;

/** The shelf's ids in their new order — each pursuit's `sortOrder` becomes its
 *  index. Ids the caller does not own are ignored rather than rejected. */
export const ReorderPursuitsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderPursuitsRequest = z.infer<typeof ReorderPursuitsRequest>;

/** A signed `delta` or an absolute `current`, in the pursuit's own unit.
 *  `total` re-aims the finish line in the same breath. */
export const LogPursuitProgressRequest = z
  .object({
    delta: z.number().optional(),
    current: z.number().min(0).optional(),
    total: z.number().positive().optional(),
    note: z.string().max(200).optional(),
  })
  .refine((v) => v.delta != null || v.current != null, {
    message: "delta or current required",
  });
export type LogPursuitProgressRequest = z.infer<
  typeof LogPursuitProgressRequest
>;

/** Promote a tracked media item to a pursuit (kind/unit/total derived). */
export const PromotePursuitRequest = z.object({
  mediaId: z.string(),
  targetDate: z.iso.date().optional(),
  linkedGoalLabel: z.string().optional(),
});
export type PromotePursuitRequest = z.infer<typeof PromotePursuitRequest>;

/** Book a finish push over the inclusive range [from, to]: a temporary
 *  higher-priority schedule version that pauses discretionary blocks. Everything
 *  returns of its own accord after `to`. */
export const FinishPushRequest = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  /** A request, not a promise — the engine clamps it to its own bounds. */
  dailyMin: z.number().int().min(30).max(240).optional(),
});
export type FinishPushRequest = z.infer<typeof FinishPushRequest>;

export const FinishPushResponse = z.object({
  versionId: z.string(),
  perDayMin: z.number().int(),
  days: z.array(Weekday).default([]),
  /** Blocks paused for the range; they return without being un-paused. */
  pausedUids: z.array(z.string()).default([]),
  note: z.string().default(""),
});
export type FinishPushResponse = z.infer<typeof FinishPushResponse>;

/** A suggested pursuit (promote candidates, amenity-adjacent games…). */
export const PursuitSuggestion = z.object({
  title: z.string(),
  kind: PursuitKind,
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  progress: PursuitProgress,
  blurb: z.string().default(""),
});
export type PursuitSuggestion = z.infer<typeof PursuitSuggestion>;

export const PursuitSuggestionsResponse = z.object({
  aiAvailable: z.boolean(),
  suggestions: z.array(PursuitSuggestion).default([]),
});
export type PursuitSuggestionsResponse = z.infer<
  typeof PursuitSuggestionsResponse
>;
