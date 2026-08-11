// Finite, project-based leisure: the pursuit vocabulary, the one ledger for
// pending work that moved, and the Pursuit entity with its DTOs.

import { z } from "zod";
import {
  ClockTime,
  NatureTag,
  NatureTags,
  TaskAppeal,
  Weekday,
} from "./core.js";
import { RecoveryAffordance } from "./time-slices.js";

// ── Pursuits (finite, project-based leisure — the Goals tab) ─────────────────
//
// A Pursuit is a thing with a finish line: finish a game/show/book, hit a
// milestone, do a one-off. Distinct from recurring profile Goals (practices —
// settings "Hobbies") and from Amenities (open-ended setups). docs/GOALS.md.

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

/**
 * Where a total came from — which is what decides whether estimate
 * uncertainty needs modelling at all, and therefore which pacing math applies.
 *
 * - `catalog`  a known fact (24 episodes, HLTB's main-story figure). Variance
 *              is ~0, so PERT/buffer machinery would be noise.
 * - `elicited` the person guessed it, so it carries planning-fallacy error and
 *              wants a three-point range (docs/PROJECTS.md § Effort).
 * - `none`     there is no scale — a single completable act, or a practice
 *              with no finish line.
 */
export const TotalSource = z.enum(["catalog", "elicited", "none"]);
export type TotalSource = z.infer<typeof TotalSource>;

/** What the pursuit is made of. The axis that actually separates
 *  `finish-game` / `finish-show` / `finish-book`, which are identical on every
 *  other axis but drive different units, categories and placement.
 *
 *  May SEED a default the person sees and can flip — a game arriving tagged
 *  leisure is the safe direction. It must never decide the register at a
 *  placement or presentation decision, and never override `Pursuit.nature`:
 *  reading work-vs-leisure off the activity is the one move the evidence
 *  directly forbids (docs/WELLBEING_EVIDENCE.md §3). */
export const PursuitMedium = z.enum(["game", "screen", "text", "none"]);
export type PursuitMedium = z.infer<typeof PursuitMedium>;

/**
 * The orthogonal axes {@link PursuitKind} conflates, so a lifelong practice can
 * hold a dated deliverable and a show can legitimately be someone's job.
 *
 * `kind` stays the wire contract and the default source. These axes describe
 * what a pursuit IS; read {@link pursuitShapeOf}'s docstring before branching
 * on them, because the live engine and API sites still key off `kind` and
 * moving one without the others is how a book ends up scheduled as play.
 *
 * Deliberately NOT an axis here: whether the thing is work or leisure. That is
 * the person's call, it lives in `Pursuit.nature`, and inferring it from the
 * activity is the one move the evidence directly forbids
 * (docs/WELLBEING_EVIDENCE.md §3).
 */
export const PursuitShape = z.object({
  /** Is there a finish line at all? `eternal` is the only kind where there
   *  isn't — and even then its dated sub-goals are terminal (§2). */
  terminal: z.boolean(),
  totalSource: TotalSource,
  medium: PursuitMedium,
});
export type PursuitShape = z.infer<typeof PursuitShape>;

/** The lossless mapping from the legacy enum. Every existing row derives its
 *  axes mechanically, so nothing needs migrating before this is useful.
 *
 *  These three axes are chosen to reproduce every live `kind` branch: the
 *  category map and unit map key off `medium`, comfort-game detection is
 *  `medium === "game"`, and the leisure nature default is
 *  `medium !== "none" || !terminal`. If you add an axis, add it because a real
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
 * **Scope, stated precisely so nobody over-reads it.** These axes describe
 * what the thing IS — whether it can finish, where its total came from, what
 * it's made of. They do NOT yet drive behaviour: every engine and API site
 * still branches on `kind`, and until the engine track honours `shape`, an
 * override here is inert (notably, the API strips `total` and `targetDate` on
 * write for `kind: "eternal"`). Read this in NEW code; do not go replacing
 * `kind` branches with it until those sites move together, or a book will
 * schedule as play.
 *
 * Falls back rather than throwing on an unrecognised kind: this runs against
 * on-device rows written by older builds, and a day plan must degrade, never
 * die mid-render.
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

/**
 * Progress toward the finish line. `total` defaults from media metadata at
 * promote time (HLTB main-story hours, episode count) and stays editable.
 * Goal distance is proportional — `d_t = (total − current) / total` — the
 * term the gradient features key off (Kivetz 2006).
 */
export const PursuitProgress = z.object({
  unit: PursuitUnit,
  current: z.number().min(0).default(0),
  total: z.number().positive().optional(),
  /** Minutes one unit costs (60 for hours, runtimeMin for episodes…) —
   *  sizes suggested sessions and the finish-push math. */
  minPerUnit: z.number().positive().optional(),
});
export type PursuitProgress = z.infer<typeof PursuitProgress>;

/** One explicit progress recording (Harkin 2016: recording beats passive). */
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

// ── One ledger for "a piece of pending work moved" ───────────────────────────

/** What a progress delta is counted in. The pursuit units plus `minutes`,
 *  which is how project work has always been logged. */
export const ProgressUnit = z.enum([...PursuitUnit.options, "minutes"]);
export type ProgressUnit = z.infer<typeof ProgressUnit>;

/** What the progress landed on. Keyed by an enum so a new kind of trackable
 *  thing is a value, never a schema change.
 *
 *  Deliberately no `practice`: what this codebase calls a practice is a
 *  profile {@link Goal}, which is keyed by LABEL and has no stable id, so a
 *  ledger pointed at one would orphan itself the first time the person renamed
 *  it — and renaming a lifelong practice is the ordinary case, not the edge.
 *  A practice with a lifetime ledger is modelled as an `eternal` pursuit
 *  (docs/GOALS.md), which is already covered here. */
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
 * behind {@link PursuitLogEntry} and `ProjectLogEntry`, which were already
 * identical apart from their unit and one enum member.
 *
 * Recording is deliberate and one-tap: explicit recording beats passive
 * tracking (Harkin 2016, d 0.43 vs 0.29), and progress monitoring is the one
 * mechanism in this whole domain with clean experimental backing for causing
 * attainment (d⁺ = 0.40 across 138 randomised experiments) — larger when the
 * information is physically recorded. Corrections are just negative deltas.
 */
export const ProgressEvent = z.object({
  /** Addressable, unlike the embedded log rows this generalises — a standalone
   *  ledger has to be correctable and de-duplicable row by row. */
  id: z.string(),
  at: z.iso.datetime(),
  /** Persisted rows mirror this to a top-level `subjectId` (plus `user`), and
   *  the index is named `progress_event_user_subject` — see {@link TimeSlice}
   *  for why the name matters as much as the columns. This is the table most
   *  exposed to unbounded growth — it generalises `Pursuit.log`, which was
   *  capped at 100 entries, and inherits no cap — so its per-subject read MUST
   *  hit an index rather than scanning a user's whole history. */
  subject: ProgressSubject,
  /** Signed delta in `unit`. */
  delta: z.number(),
  /**
   * The unit this delta is counted in, which is the subject's own unit — a
   * pursuit's `progress.unit`, or `minutes` for project work and todos.
   *
   * NEVER sum `delta` across events without converting: `hours` and `minutes`
   * both live in this ledger and differ by 60. Use {@link progressMinutes},
   * which is the only sanctioned way to add two of these together.
   */
  unit: ProgressUnit,
  note: z.string().max(200).optional(),
  /** `media-sync` = credited from the watchlist after the user confirmed. */
  source: z.enum(["user", "llm", "media-sync"]).default("user"),
});
export type ProgressEvent = z.infer<typeof ProgressEvent>;

/** Recording contract. `at` is optional so a plain "I did this" records now;
 *  `id` is the server's. Corrections are negative deltas, never edits, so
 *  there is no update shape by design — the ledger is append-only.
 *
 *  `source` is omitted rather than accepted: provenance is stamped from the
 *  authenticated channel, never taken from the caller. This one matters more — `GOALS.md` promises that
 *  auto-detected progress is OFFERED and only logged once the user confirms,
 *  and `source` is the field that makes that promise auditable. A caller able
 *  to post `source: "user"` turns the audit into a fiction. */
export const RecordProgressRequest = ProgressEvent.omit({
  id: true,
  source: true,
}).extend({ at: z.iso.datetime().optional() });
export type RecordProgressRequest = z.infer<typeof RecordProgressRequest>;

/**
 * Minutes a progress delta represents, or `null` when it genuinely cannot be
 * known.
 *
 * Most pursuits log in episodes, chapters or pages, so pass the subject's
 * `progress.minPerUnit` and those convert too — without it this would return
 * null for nearly every real pursuit event and callers would rebuild the
 * conversion by hand, which is what it exists to prevent.
 *
 * Null rather than 0 is deliberate: a silent zero under-counts a ledger. Do
 * NOT write `sum += progressMinutes(ev) ?? 0` — use {@link sumProgressMinutes},
 * which refuses to answer at all rather than answer wrongly.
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
 *  from a small one, and it is the shape a reader will trust. */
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
 * A ledger row with its subject's declared register projected onto it.
 *
 * The register decides whether a surface may show a number at all — no counter
 * on a leisure-register item by default (docs/WELLBEING_EVIDENCE.md §4.1) — and
 * a bare `ProgressEvent` carries only a subject id. Without
 * this, the first surface to render a ledger has to re-fetch every subject just
 * to learn what it is allowed to display, which makes the cheap path (render
 * everything) the non-compliant one. That is the wrong way round: the correct
 * behaviour should be the one that costs nothing.
 *
 * Projected at read from whatever owns the subject; never stored, because the
 * register lives on the subject and a copy would go stale the moment someone
 * re-tags it.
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
 * A sitting window as a WRITE accepts it — the same slot, with a label that has
 * to say something.
 *
 * The name is not decoration: {@link ConfirmExamPlanRequest.slotLabel} picks the
 * real sitting BY it, so an unnamed window is one nobody can confirm, and it
 * renders as a blank chip in the dialog.
 *
 * **Three doors write a window, and all three go through this schema now.** The
 * two request DTOs below, and — because the chat path reaches `ExamsService`
 * with no runtime parse between it and storage — the `plan_exam_prep` and
 * `update_exam_plan` tools, which each restated the slot and are now built from
 * this. `plan_exam_prep` was the worst of them: its copy carried
 * `label: z.string().default("")`, so it did not merely admit an empty name, it
 * MANUFACTURED one for any window the model left unnamed.
 *
 * A fourth door is compile-time-typed only — the standalone runtime's
 * `local-exams.ts` hands `CreateExamPlanRequest` straight to the planner — and
 * it is safe today because the exam dialog's `windowsPayload` derives a label
 * from each window's start hour. That is an app-core helper holding a schema's
 * line: if the auto-label ever goes, this bound is not what was keeping that
 * door shut.
 *
 * **The bound lives here and NOT on {@link ExamSlot} itself, deliberately.**
 * `ExamSlot` is what every stored `ExamPlan.config.slots` and `PursuitExam`
 * parses through, and a `""` was reachable for as long as those tools restated
 * the shape. Tightening the entity would stop those rows parsing — and
 * `ExamPlanRepository.listByUser` drops what will not parse
 * (`safeParse(...).flatMap(p => p.success ? [p.data] : [])`), so the fix for a
 * vanishing exam would itself vanish exams. Additive at the door, unchanged for
 * anything already written.
 */
export const ExamSlotInput = ExamSlot.extend({
  label: ExamSlot.shape.label.min(1),
});
export type ExamSlotInput = z.infer<typeof ExamSlotInput>;

/**
 * Exam scheduling carried ON the obligation pursuit, so the deterministic
 * engine can place practice from the pursuit list alone — exam plans are
 * server-only, but pursuits reach the engine on every path (server AND
 * on-device). The ExamPlan stays the editable source of truth; the exam flow
 * mirrors the placement-relevant bits here.
 *
 * The rotation principle (docs/research): while the slot is UNCONFIRMED you
 * cannot match practice to an unknown test time, so practice rotates across
 * every candidate window — encoding variability + variability-of-practice
 * (Battig 1966; Shea & Morgan 1979) train transfer to whichever turns out
 * real. Once CONFIRMED it collapses to that one window (synchrony effect /
 * time-of-day-specific consolidation — perform at the hour you trained).
 */
export const PursuitExam = z.object({
  /** Candidate sitting windows; practice rotates across these while tentative. */
  windows: z.array(ExamSlot).min(1),
  /** Practice sessions per week — the rotation's cadence (the auto-spread). */
  cadencePerWeek: z.number().int().min(1).max(7),
  /** Explicit training weekdays; when set they gate practice instead of the
   *  cadence spread (the user picks the days — Pendi never decides them). */
  days: z.array(Weekday).min(1).max(7).optional(),
  /** Length of each self-study practice session, minutes. */
  durationMin: z.number().int().min(15).max(480),
  /** The confirmed sitting window once known — practice locks here (no rotation). */
  confirmed: ExamSlot.optional(),
});
export type PursuitExam = z.infer<typeof PursuitExam>;

export const Pursuit = z.object({
  id: z.string(),
  title: z.string().min(1).max(120),
  kind: PursuitKind,
  /** The orthogonal axes, when they diverge from what `kind` implies — a
   *  self-set total on a tracked show, a practice that has grown a finish
   *  line. Absent means "exactly what the kind says"; read it through
   *  {@link pursuitShapeOf} — and read that helper's docstring before you act
   *  on it, because it does not yet drive behaviour and the live branches
   *  still key off `kind`. */
  shape: PursuitShape.optional(),
  /**
   * The long-lived pursuit this one is a deliverable OF — "the third movement
   * by Friday" pointing at "perfect the piano".
   *
   * A sub-goal is a pursuit in its own right, with its own `progress`, and
   * that separation is the whole point: a practice's `progress.current` IS its
   * lifetime ledger, so computing goal distance over it would compute against
   * the ledger and make a lifelong practice read "almost done" — exactly what
   * docs/GOALS.md promises never to say. The child carries the finish line;
   * the parent carries the accumulation, and never gains goal distance.
   *
   * Keyed by id, not by label, so renaming a practice — the ordinary case over
   * a lifetime — cannot orphan its deliverables.
   *
   * Surfaces must show the parent ALONGSIDE the child: a sub-goal severed from
   * the purpose it serves is the one that gets delayed forever
   * (docs/WELLBEING_EVIDENCE.md §1, Höchli et al.).
   *
   * **Exactly one level.** A pursuit that has a parent must not itself be a
   * parent, and must not name itself. The model has no meaning beyond one hop
   * — the parent accumulates, the child finishes — and "show the parent
   * alongside the child" stops being answerable the moment the chain is
   * longer. Both rules are the repository's to enforce, not this schema's: a
   * create request has no id yet so self-reference is impossible there, an
   * update knows the id from its route, and a refinement on this entity would
   * break the `.omit()`/`.partial()` derivation its own request DTOs rely on.
   */
  parentPursuitId: z.string().optional(),
  /** TrackedMedia.id, when promoted from the watch/read/game lists. */
  mediaId: z.string().optional(),
  imageUrl: z.string().optional(),
  /** The user's custom cover: the id of an image `media` library item they
   *  own, linked here (their asset — unlinking never deletes it). Overrides
   *  `imageUrl` at display without destroying it; the wire layer resolves
   *  the item's cacheable url into `imageUrl` at read, falling back to any
   *  provider art if the item is gone. Set only via the dedicated cover
   *  endpoints — create/update requests never carry it. */
  coverItemId: z.string().optional(),
  progress: PursuitProgress,
  targetDate: z.iso.date().optional(),
  /** Set when this pursuit is an exam: its sitting windows + cadence drive
   *  engine-placed rotating practice. Absent on ordinary pursuits. */
  exam: PursuitExam.optional(),
  /** Recurring profile Goal (label) this pursuit advances, if any. */
  linkedGoalLabel: z.string().optional(),
  /** Recovery experiences a session affords (docs/GOALS.md). */
  affordances: z.array(RecoveryAffordance).optional(),
  /** How this pursuit sits with them — see {@link TaskAppeal}. */
  appeal: TaskAppeal.optional(),
  /** Combinable nature tags (see NatureTag) — whose time, what character. */
  nature: NatureTags.default(["personal"]),
  /** Manual shelf position (drag to reorder) — lower first, unset sinks. */
  sortOrder: z.number().int().min(0).optional(),
  status: PursuitStatus.default("active"),
  /** Explicit recordings, oldest→newest; server caps the tail at 100. */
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
  /** Exam scheduling (set by the exam flow, not the manual pursuit form). */
  exam: PursuitExam.optional(),
  linkedGoalLabel: z.string().optional(),
  /** Makes this a deliverable OF a longer-lived pursuit — see
   *  {@link Pursuit.parentPursuitId}. Exposed here so the field is reachable
   *  through the ordinary form and its LLM twin, rather than being a shape
   *  nothing can set. */
  parentPursuitId: z.string().optional(),
  affordances: z.array(RecoveryAffordance).optional(),
  appeal: TaskAppeal.optional(),
  nature: z.array(NatureTag).optional(),
});
export type CreatePursuitRequest = z.infer<typeof CreatePursuitRequest>;

/**
 * Patch a pursuit. A merge, so an absent key leaves the stored value — and the
 * three fields the editor lets somebody EMPTY are nullable for that reason
 * (see {@link UpdateTodoRequest} for the family rule).
 *
 * `mediaId` and `imageUrl` are pointedly NOT here: a cover is changed and
 * removed through the cover endpoints, which own the link to the library item,
 * and the wire `imageUrl` on an edit is a derived presigned url that must never
 * be written back over the stored art.
 */
export const UpdatePursuitRequest = CreatePursuitRequest.partial().extend({
  status: PursuitStatus.optional(),
  /** A finish line someone set and then decided not to keep. Also how an exam
   *  plan re-aims its pursuit when its own date is cleared. */
  targetDate: CreatePursuitRequest.shape.targetDate.nullable(),
  /** `null` unlinks — the pursuit stops preferring the goal's block, exactly as
   *  {@link UpdateProjectRequest.linkedGoalLabel} does for a project. The
   *  editor's picker already offers "None"; before this it did nothing. */
  linkedGoalLabel: CreatePursuitRequest.shape.linkedGoalLabel.nullable(),
  appeal: CreatePursuitRequest.shape.appeal.nullable(),
});
export type UpdatePursuitRequest = z.infer<typeof UpdatePursuitRequest>;

/** Drag-to-reorder: the shelf's ids in their new order — each pursuit's
 *  `sortOrder` becomes its index. Ids you don't own are ignored. */
export const ReorderPursuitsRequest = z.object({
  ids: z.array(z.string()).min(1).max(200),
});
export type ReorderPursuitsRequest = z.infer<typeof ReorderPursuitsRequest>;

/** Record progress: a signed `delta` or an absolute `current`, in `unit`s.
 *  `total` optionally re-aims the finish line in the same breath ("going
 *  for 100% — that's 120h"). */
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

/**
 * Book a finish push: a temporary higher-priority schedule version that
 * reserves entertainment time for a near-complete pursuit over [from, to],
 * pausing discretionary blocks if needed. Everything returns after `to`.
 */
export const FinishPushRequest = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  /** Per-day minutes override; engine clamps to its harmonious bounds. */
  dailyMin: z.number().int().min(30).max(240).optional(),
});
export type FinishPushRequest = z.infer<typeof FinishPushRequest>;

export const FinishPushResponse = z.object({
  versionId: z.string(),
  perDayMin: z.number().int(),
  days: z.array(Weekday).default([]),
  /** Discretionary recurring blocks paused for the range (auto-return). */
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
