/**
 * Projects — multi-step, deadline-driven tracking (docs/PROJECTS.md). Pure
 * like the rest of the engine: data in, decisions out; no I/O, no clocks, no
 * models. Constants live in catalog.ts (`PROJECT_TUNING`) and trace to
 * docs/research/EXTRACTED_PARAMETERS.md ("Projects — scheduling, estimation
 * & health").
 *
 * Five ideas carry this module:
 *  - effort is PERT three-point (Malcolm 1959), honestly synthesized when the
 *    user gives one number — skewed upward, with the padding pooled into ONE
 *    visible buffer (CCPM; Geekie & Steyn 2008), never per-step slack;
 *  - criticality is CPM float over the project's own capacity calendar
 *    (Kelley & Walker 1959); negative float is a first-class "recover or
 *    renegotiate" state, never silent compression (GAO-16-89G);
 *  - the health signal is a fever chart recomputed statelessly on every read
 *    (Herroelen & Leus 2002) — a comfort cue with honest levers, never an
 *    alarm; no target date means no pressure by design;
 *  - the projected finish is a RANGE (seeded Monte Carlo, mulberry32 over an
 *    FNV-1a hash — same inputs, same percentiles), because the deterministic
 *    date is an optimistic floor at path merges (MacCrimmon & Ryavec 1962);
 *  - the day MIRRORS the ideal timeline: every session the fill (or the group
 *    allocation) plans for a date lands on that day's plan, so accepted work
 *    reserves its time — blocked or future — and any change reflows every
 *    member's days on the next read; group division is a deterministic
 *    multi-skill list scheduler (Kolisch & Hartmann 1999) — zero model calls
 *    anywhere.
 */
import type {
  Commitment,
  LogProjectStepRequest,
  NatureTag,
  OnboardingProfile,
  OverridePatch,
  PlanBlock,
  Project,
  ProjectAllocation,
  ProjectHealth,
  ProjectListItem,
  ProjectMember,
  ProjectPairTiming,
  ProjectSchedule,
  ProjectStep,
  ProjectStepPlan,
  Weekday,
} from "@pendi/types";
import { precisionForBlock } from "@pendi/types";
import { HOSTS_ITS_OWN_WORK, PROJECT_TUNING } from "./catalog.js";
import { defaultDelta } from "./activities.js";
import {
  type WeeklyCapacity,
  commitmentOfBlock,
  commitmentSpansOn,
  typicalProjectBudgetMin,
  weeklyCapacity,
} from "./capacity.js";
import { energyAt, awakeWindow, parseClock } from "./energy-model.js";
import { kindForNatures, obligatedCeilingFor } from "./pursuits.js";
import {
  WEEKDAY_ORDER,
  addDaysISO,
  bandFor,
  blockSlug,
  busyIntervalsOf,
  daysBetweenISO,
  firstFreeSlot,
  isoAt,
  minutesOfISO,
  weekdayOf,
} from "./time.js";
import { dayReferenceMs, todoDeadlineMs, urgencyScore } from "./urgency.js";

export { PROJECT_TUNING };

/** Reference frame for every capacity computation — the caller supplies the
 *  viewed day (never a clock read) and optional fallbacks the project's own
 *  settings override. */
export interface ProjectCapacityCtx {
  refDate: string;
  dailyBudgetMin?: number;
  workingDays?: Weekday[];
  /** The user's commitments, so a project paired to one draws its capacity
   *  calendar from that commitment (the days it actually runs, the minutes it
   *  can actually hold) instead of the generic default. Omit and every project
   *  behaves exactly as an unpaired one — the pairing is additive. */
  commitments?: Commitment[];
  /**
   * The weekly capacity forecast (capacity.ts) — what the person's days
   * actually hold, derived from the recurring skeleton rather than from a day
   * plan (which is what would make this circular).
   *
   * Supplying it is what makes `dailyBudgetMin` an ANSWER rather than a
   * constant: `ctxFromCapacity` reads a typical day off it. Omit and every
   * computation falls back to `PROJECT_TUNING.defaultDailyBudgetMin` exactly
   * as before, so the forecast is additive at every call site.
   */
  capacity?: WeeklyCapacity;
  /**
   * The person, when the caller has them but no forecast.
   *
   * The convergence lever. A frame carrying neither `capacity` nor `profile`
   * has nothing to reason from and falls back to the 60-minute constant — and
   * the day plan, which always has the profile, does not. Two surfaces then
   * answer the SAME question about the SAME project differently, which is
   * worse than either answer alone: the project timeline and the day plan
   * assert (`placeProjectBlocks` says so in as many words) that they read one
   * capacity calendar.
   *
   * So: give a ctx a profile and it derives the same forecast the day plan
   * uses. Better still, build it with {@link projectCapacityCtx}, which takes
   * the profile and cannot be constructed wrong.
   */
  profile?: OnboardingProfile;
}

/**
 * Resolve a caller-supplied frame before anything reads it.
 *
 * Every public entry point funnels through here, so a hand-built
 * `{ refDate, commitments }` — which is what every call site outside the day
 * plan looked like before the forecast existed — converges on the day plan's
 * answer as soon as it carries a profile, instead of silently diverging.
 *
 * Done ONCE per public call rather than inside `budgetFor`, which runs per
 * project per read: deriving a forecast is a bounded weekly placement pass,
 * cheap once and wasteful five times.
 */
function resolvedCtx(ctx: ProjectCapacityCtx): ProjectCapacityCtx {
  if (ctx.capacity || !ctx.profile) return ctx;
  return ctxFromCapacity(
    ctx.refDate,
    weeklyCapacity(ctx.profile),
    ctx.commitments ?? ctx.profile.commitments,
    ctx.profile,
    ctx,
  );
}

/**
 * The blessed way to build a frame: from the person.
 *
 * Exists so no caller has to know that `dailyBudgetMin` wants a median day, or
 * remember to pass a forecast. Hand-rolling `{ refDate }` is still legal and
 * still additive — it just answers with the default budget, which is a
 * DIFFERENT answer from the one the day plan gives, and that is the whole
 * reason this function is here.
 */
export function projectCapacityCtx(
  profile: OnboardingProfile,
  refDate: string,
  opts: { capacity?: WeeklyCapacity } = {},
): ProjectCapacityCtx {
  return ctxFromCapacity(
    refDate,
    opts.capacity ?? weeklyCapacity(profile),
    profile.commitments,
    profile,
  );
}

/**
 * The reference frame, populated from a capacity forecast.
 *
 * The one place `ProjectCapacityCtx.dailyBudgetMin` is filled in: a slot the
 * architecture reserved for a global answer and no caller ever populated, so
 * the fill decided minutes-per-day from a 60-minute constant while a rich
 * budget vocabulary sat unread beside it.
 *
 * `workingDays` is deliberately LEFT ALONE. The tempting derivation — "the
 * weekdays with free time" — is wrong for exactly the projects that need this
 * most: a `during`-paired project works best on the days that have no free
 * time at all, because it spends the commitment's minutes, not the day's. Free
 * time is not a working-day test, and inventing one here would quietly stop
 * scheduling the work that belongs inside a job.
 */
function ctxFromCapacity(
  refDate: string,
  capacity: WeeklyCapacity | undefined,
  commitments: Commitment[] | undefined,
  profile?: OnboardingProfile,
  /** The frame being upgraded, when there is one — an explicit
   *  `dailyBudgetMin` the caller set by hand is theirs and survives. */
  base?: ProjectCapacityCtx,
): ProjectCapacityCtx {
  return {
    ...base,
    refDate,
    ...(commitments ? { commitments } : {}),
    ...(profile ? { profile } : {}),
    ...(capacity
      ? {
          capacity,
          dailyBudgetMin:
            base?.dailyBudgetMin ??
            typicalProjectBudgetMin(capacity, {
              floorMin: PROJECT_TUNING.sessionMinMin,
              ceilingMin: PROJECT_TUNING.defaultDailyBudgetMin,
            }),
        }
      : {}),
  };
}

// ── Commitment pairing (a project that belongs to work / school / a class) ───

/**
 * Default timing for a pairing the user hasn't decided explicitly.
 *
 * A commitment you SIT INSIDE for hours can host the work it generates: the
 * report written at the job belongs to the job's hours. A commitment that IS
 * the activity cannot — you do not write the lab report during the lecture, or
 * take a call inside a dentist appointment — so its work sits around it.
 *
 * Membership lives in `HOSTS_ITS_OWN_WORK` (catalog.ts) rather than a branch
 * here, so a new CommitmentType is a decision someone makes rather than one it
 * inherits by accident. `other` is deliberately NOT a member: it is the
 * catch-all, so it is the type whose span we know least about, and `around` is
 * the option that assumes less about hours the user never described.
 *
 * A default, never a verdict: the editor shows it and the user's pick wins.
 */
export function defaultPairTiming(type: Commitment["type"]): ProjectPairTiming {
  return HOSTS_ITS_OWN_WORK.has(type) ? "during" : "around";
}

/** The commitment a project is paired to, when it still exists. A commitment
 *  deleted out from under a project degrades it to unpaired rather than
 *  erroring — the project keeps every session, just on free time again. */
function pairedCommitment(
  project: Project,
  ctx: ProjectCapacityCtx,
): Commitment | undefined {
  const id = project.commitment?.id;
  if (!id) return undefined;
  return ctx.commitments?.find((c) => c.id === id);
}

/** The pairing resolved to a live commitment + an effective timing, or
 *  undefined when the project is personal (or its commitment is gone). */
function pairingOf(
  project: Project,
  ctx: ProjectCapacityCtx,
): { commitment: Commitment; timing: ProjectPairTiming } | undefined {
  const commitment = pairedCommitment(project, ctx);
  if (!commitment) return undefined;
  return {
    commitment,
    timing: project.commitment?.timing ?? defaultPairTiming(commitment.type),
  };
}

/** Does the project's own working-day pick leave NOTHING once intersected with
 *  its commitment's days? A reachable state (pair to a Mon–Fri job, then narrow
 *  the project to weekends), and the one case where a paired project can never
 *  schedule anything. Callers surface it; the fill refuses to walk. */
function pairingLeavesNoDays(
  project: Project,
  ctx: ProjectCapacityCtx,
): boolean {
  const set = workingSetFor(project, ctx);
  return set != null && set.size === 0;
}

/** Is this project paired `during` a commitment that declares NO penetrable
 *  minutes (`headspaceMin: 0`)? The other way a paired project can never
 *  schedule anything — the days exist, the room inside them does not. Callers
 *  surface it; the fill refuses to walk (see `capacityFill`). */
function hostsNoWork(project: Project, ctx: ProjectCapacityCtx): boolean {
  const pair = pairingOf(project, ctx);
  return pair?.timing === "during" && pair.commitment.headspaceMin === 0;
}

/**
 * The honest note for THAT state — and unlike `noOverlapNote`, it belongs to
 * the PROJECT'S OWN VIEW and nowhere else.
 *
 * The distinction is the whole point. A pairing whose days never overlap is a
 * misconfiguration: the person did not mean it, so telling them daily is help.
 * `headspaceMin: 0` is a DECLARATION — "there is no room inside this shift" —
 * and its own answer is correct. Repeating it in the day plan every morning
 * would be a standing nudge to undo a deliberate choice, which is exactly the
 * re-engagement pattern docs/WELLBEING_EVIDENCE.md §4.5 forbids. Stated once,
 * where someone has gone to look at the project.
 *
 * Names both sides, offers the exits, and never scolds. It deliberately avoids
 * the `during`/`around` words: those are enum values, and copy that only makes
 * sense if the editor happens to use the same two labels is copy that will
 * quietly stop making sense.
 */
function noHeadspaceNote(project: Project, commitmentLabel: string): string {
  return `${commitmentLabel} is set as having no room inside it for other work, so ${project.title} isn't given any time there. Setting aside some focus time within ${commitmentLabel}, or planning this one around those hours instead, both open it up.`;
}

/** The clamp note: a `during` budget quietly capped at the container's
 *  headspace. docs/PROJECTS.md promises of the pre-existing span cap that "the
 *  cap is never silent", and a number the person typed being halved without a
 *  word is the same failure the cross-project reconciler deliberately refuses
 *  to commit. Project view only, for the reason above. */
function headspaceClampNote(
  project: Project,
  commitmentLabel: string,
  askedMin: number,
  effectiveMin: number,
): string {
  return `${project.title} is set to ${askedMin} minutes a day, and ${commitmentLabel} has ${effectiveMin} minutes of room inside it, so ${effectiveMin} is what gets planned. Widening that room, or planning this one around those hours instead, gives it the full ${askedMin}.`;
}

/** The honest note for that state: name both sides, offer the two exits. */
function noOverlapNote(project: Project, commitmentLabel: string): string {
  return `${project.title} is set to days that ${commitmentLabel} doesn't run, so there's nowhere for it to go yet. Widening its days, or pairing it elsewhere, sorts it.`;
}

/** A commitment's span in minutes from its own clock, unwrapping an overnight
 *  end (the 22:00 → 06:00 shift is 8 hours, not −16). */
function commitmentSpanMin(c: Commitment): number {
  const s = parseClock(c.start ?? "09:00");
  const e = parseClock(c.end ?? "17:00");
  return (e <= s ? e + 1440 : e) - s;
}

// ── Identity ─────────────────────────────────────────────────────────────────

/** uid of a project step's placed session block (shared by engine, API,
 *  local mode, UI — the `project-` prefix is what keep-rows key off). */
export function projectUid(projectId: string, stepId: string): string {
  return `project-${projectId}-${stepId}`;
}

/** Is `date` inside one of the step's declared BREAK periods? Absolute: a
 *  break day gets literally zero minutes — no auto fill, no pin — and the
 *  schedule reflows around it (reversed ranges are read min/max, tolerant). */
export function onBreak(step: ProjectStep, date: string): boolean {
  return (step.breaks ?? []).some((b) => {
    const lo = b.from <= b.to ? b.from : b.to;
    const hi = b.from <= b.to ? b.to : b.from;
    return date >= lo && date <= hi;
  });
}

/** Parse a placed project block's uid back to its project + step. Record ids
 *  may themselves contain dashes, so the uid is matched against the KNOWN
 *  project ids instead of split blindly. Null when it isn't a project block
 *  (or the project isn't in the caller's list). */
export function projectRefOfUid(
  uid: string,
  projectIds: Iterable<string>,
): { projectId: string; stepId: string } | null {
  if (!uid.startsWith("project-")) return null;
  for (const id of projectIds) {
    const prefix = `project-${id}-`;
    if (uid.startsWith(prefix) && uid.length > prefix.length) {
      return { projectId: id, stepId: uid.slice(prefix.length) };
    }
  }
  return null;
}

// ── Effort: PERT three-point, honestly synthesized (docs/PROJECTS.md) ────────

/** The resolved (O, M, P) triple, synthesizing the missing legs upward-skewed
 *  (O = 0.85·M, P = 1.5·M — 1.75·M for an optimistic time sense). Normalized
 *  so O ≤ M ≤ P even when a user's explicit legs cross. */
function effortTriple(
  step: ProjectStep,
  optimistic?: boolean,
): { o: number; m: number; p: number } {
  const m = step.estimateMin ?? PROJECT_TUNING.defaultStepEstimateMin;
  const rawO = step.optimisticMin ?? PROJECT_TUNING.synthO * m;
  // A dreaded step fights back: avoidance and re-approach widen its real
  // spread, so the SYNTHESIZED pessimistic leg grows — pooling into the
  // buffer, never onto the step's dates (docs/PROJECTS.md; the user's own
  // explicit pessimisticMin is never second-guessed).
  const dread = step.appeal === "dread" ? PROJECT_TUNING.dreadSpreadFactor : 1;
  const rawP =
    step.pessimisticMin ??
    (optimistic ? PROJECT_TUNING.synthPOptimistic : PROJECT_TUNING.synthP) *
      dread *
      m;
  return { o: Math.min(rawO, m), m, p: Math.max(rawP, m) };
}

/** PERT expected effort te = (O + 4M + P) / 6, minutes (rounded). */
export function stepEffortMin(step: ProjectStep, optimistic?: boolean): number {
  const { o, m, p } = effortTriple(step, optimistic);
  return Math.round((o + 4 * m + p) / 6);
}

/** Per-step safety margin SM = P − M, minutes (rounded) — the raw material
 *  the pooled buffer aggregates; never rendered as per-step slack. */
export function stepSafetyMin(step: ProjectStep, optimistic?: boolean): number {
  const { m, p } = effortTriple(step, optimistic);
  return Math.max(0, Math.round(p - m));
}

/** Remaining effort of one step, minutes (0 when done). */
function stepRemainingMin(step: ProjectStep, optimistic?: boolean): number {
  if (step.status === "done") return 0;
  return Math.max(0, stepEffortMin(step, optimistic) - step.loggedMin);
}

/** Total remaining effort across steps (in-progress steps count te − logged). */
export function projectRemainingMin(
  steps: ProjectStep[],
  optimistic?: boolean,
): number {
  return steps.reduce((n, s) => n + stepRemainingMin(s, optimistic), 0);
}

// ── Dependencies: DAG hygiene + deterministic topological order ─────────────

/** Would setting `dependsOn` on `stepId` close a dependency loop? (Cycles are
 *  rejected at the door — the engine tolerates them, the form prevents them.) */
export function wouldCreateCycle(
  steps: ProjectStep[],
  stepId: string,
  dependsOn: string[],
): boolean {
  const deps = new Map(steps.map((s) => [s.id, s.dependsOn]));
  deps.set(stepId, dependsOn);
  const seen = new Set<string>();
  const stack = [...dependsOn];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === stepId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of deps.get(id) ?? []) stack.push(d);
  }
  return false;
}

/** Deterministic step comparator: the user's drag order wins, then creation
 *  time, then id — the tiebreak used everywhere so replans are stable. */
const stepCmp = (a: ProjectStep, b: ProjectStep): number => {
  if (a.order !== b.order) return a.order - b.order;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/**
 * Topological order (Kahn): among ready steps the lowest `order` goes first
 * (then createdAt, then id). Cycles — which upstream validation should have
 * prevented — are tolerated by releasing the lowest-ordered stuck step, i.e.
 * the back-edge into it is dropped rather than the whole plan refused.
 */
export function sortSteps(steps: ProjectStep[]): ProjectStep[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const placed = new Set<string>();
  const pending = [...steps];
  const out: ProjectStep[] = [];
  while (pending.length) {
    const ready = pending.filter((s) =>
      s.dependsOn.every((d) => !byId.has(d) || placed.has(d)),
    );
    const pool = ready.length ? ready : pending; // cycle → break by order
    const pick = pool.reduce((a, b) => (stepCmp(a, b) <= 0 ? a : b));
    out.push(pick);
    placed.add(pick.id);
    pending.splice(pending.indexOf(pick), 1);
  }
  return out;
}

/** Did the step list contain a dependency loop? (Detected from the tolerant
 *  topo order: a dep that lands AFTER its dependent means an edge was cut.) */
function hasCycle(ordered: ProjectStep[]): boolean {
  const pos = new Map(ordered.map((s, i) => [s.id, i]));
  return ordered.some((s, i) =>
    s.dependsOn.some((d) => (pos.get(d) ?? -1) > i),
  );
}

/** Blocked is DERIVED, never stored: any dependency not done yet. */
/**
 * True when an active project's deadline has passed without a decision.
 * Due TODAY is still active; the shelf begins the day after `targetDate`.
 * Derived, never stored — extending the date un-archives instantly
 * (deadline honesty, docs/PROJECTS.md).
 */
export function pastDue(
  project: Pick<Project, "status" | "targetDate">,
  refDate: string,
): boolean {
  return (
    project.status === "active" &&
    project.targetDate != null &&
    project.targetDate < refDate
  );
}

/** The shelf a project presents on for a given day — derived, never stored. */
export type ProjectShelf = "active" | "past-due" | "resting" | "done";
export function effectiveShelf(
  project: Pick<Project, "status" | "targetDate">,
  refDate: string,
): ProjectShelf {
  if (project.status === "done") return "done";
  if (project.status === "shelved") return "resting";
  return pastDue(project, refDate) ? "past-due" : "active";
}

/**
 * The assignee whose work this step IS — a `proposed` hand-off counts as
 * nobody's until the delegate accepts (consent before workload; absent
 * status = accepted, covering self-pickup and legacy rows).
 */
export function effectiveAssignee(
  s: Pick<ProjectStep, "assignee" | "assigneeStatus">,
): string | undefined {
  if (!s.assignee) return undefined;
  return (s.assigneeStatus ?? "accepted") === "accepted"
    ? s.assignee
    : undefined;
}

export function stepBlocked(
  step: ProjectStep,
  byId: Map<string, ProjectStep>,
): boolean {
  return step.dependsOn.some((d) => {
    const dep = byId.get(d);
    return dep != null && dep.status !== "done";
  });
}

// ── Progress logging (one shared pure mutation — server and local agree) ────

/**
 * Apply one log/done event to a step. `deltaMin` accumulates (corrections are
 * negative deltas; logged minutes never drop below 0); `done: true` completes
 * the step at `at`; `done: false` reopens it (in-progress when minutes are
 * logged, todo otherwise, completion cleared). Logging minutes on an open
 * step marks it in-progress. The project-level log entry (and its
 * `PROJECT_TUNING.logCap` tail) is the caller's to append — this stays a
 * pure step transform.
 */
export function applyStepLog(
  step: ProjectStep,
  req: LogProjectStepRequest,
  at: string,
): ProjectStep {
  const loggedMin = Math.max(0, step.loggedMin + (req.deltaMin ?? 0));
  let status = step.status;
  let completedAt = step.completedAt;
  if (req.done === true) {
    status = "done";
    completedAt = at;
  } else if (req.done === false) {
    status = loggedMin > 0 ? "in-progress" : "todo";
    completedAt = undefined;
  } else if (status === "todo" && (req.deltaMin ?? 0) > 0) {
    status = "in-progress";
  }
  return { ...step, loggedMin, status, completedAt };
}

// ── Working-day calendar (the project's own capacity frame) ──────────────────

type WorkingSet = ReadonlySet<Weekday> | null;

const workingSetFor = (
  project: Project,
  ctx: ProjectCapacityCtx,
): WorkingSet => {
  const wd = project.workingDays ?? ctx.workingDays;
  const own = wd?.length ? new Set(wd) : null;
  const pair = pairingOf(project, ctx);
  // Defensive on `days`/`start`/`end` throughout: they carry zod defaults, but
  // this module also runs against on-device rows written by older builds, and
  // a malformed commitment must degrade the project to unpaired, never throw
  // in the middle of a day plan.
  const pairDays = pair?.commitment.days ?? [];
  if (!pair || !pairDays.length) return own;
  // A paired project runs on the days its commitment does: `during` work can
  // only happen while the commitment is happening, and `around` work defaults
  // to the same rhythm (the coursework rides the class's week). The project's
  // OWN working days still narrow it — the user picking Fridays out of a
  // Mon–Fri job means Fridays, never Fridays plus the rest.
  const days = new Set(pairDays);
  return own ? new Set([...own].filter((d) => days.has(d))) : days;
};

const budgetFor = (project: Project, ctx: ProjectCapacityCtx): number => {
  const own =
    project.dailyBudgetMin ??
    ctx.dailyBudgetMin ??
    PROJECT_TUNING.defaultDailyBudgetMin;
  const pair = pairingOf(project, ctx);
  // Work placed INSIDE a commitment cannot exceed the PENETRABLE part of it.
  // `around` work draws on free time, which the commitment's length says
  // nothing about, so it is untouched.
  if (pair?.timing !== "during") return own;
  const head = pair.commitment.headspaceMin;
  // Zero is legal and it means something: this container hosts no work. A
  // shift with no penetrable minutes is a real answer, not a missing one, so
  // it short-circuits rather than being clamped to. Every consumer below
  // treats a non-positive budget as "nothing schedules here" — feeding 0
  // onward would make `capacityFill`'s remaining total stop decreasing (it
  // spins to FILL_MAX_WORKING_DAYS) and `remaining / budget` become 0/0, which
  // sorts as NaN in the candidate order.
  if (head === 0) return 0;
  // Unset means UNKNOWN, not zero: fall back to the whole span, which is what
  // the engine always used. It overstates — it says an eight-hour job can
  // absorb eight hours of side work — but it is the number every existing
  // project was planned against, so gaining the field is what changes
  // behaviour, never merely upgrading. The field's own contract is the
  // `Commitment.headspaceMin` docstring in @pendi/types; the design is
  // docs/plans/projects-coherence.md §4.2. (docs/PROJECTS.md still documents
  // only the whole-span clamp — a doc gap tracked in #180, not a code one.)
  return Math.min(own, head ?? commitmentSpanMin(pair.commitment));
};

/** The declared budget, the effective one, and the container — when a
 *  non-zero `headspaceMin` actually cuts the ask. Null when nothing is lost
 *  (unpaired, `around`, no headspace declared, or the budget already fits),
 *  and null for `headspaceMin: 0`, which is a closed door rather than a clamp
 *  and has its own note. */
function headspaceClampOf(
  project: Project,
  ctx: ProjectCapacityCtx,
): {
  commitment: Commitment;
  askedMin: number;
  effectiveMin: number;
} | null {
  const pair = pairingOf(project, ctx);
  if (pair?.timing !== "during") return null;
  const head = pair.commitment.headspaceMin;
  if (head == null || head <= 0) return null;
  const asked =
    project.dailyBudgetMin ??
    ctx.dailyBudgetMin ??
    PROJECT_TUNING.defaultDailyBudgetMin;
  if (asked <= head) return null;
  return { commitment: pair.commitment, askedMin: asked, effectiveMin: head };
}

const isWorkingDay = (date: string, days: WorkingSet): boolean =>
  days == null || days.has(weekdayOf(date));

/** Working days in [from, to] inclusive (0 when to < from). Arithmetic over
 *  whole weeks so year-long ranges stay O(1)-ish. */
function countWorkingDays(from: string, to: string, days: WorkingSet): number {
  if (to < from) return 0;
  const n = daysBetweenISO(from, to) + 1;
  if (days == null) return n;
  const weeks = Math.floor(n / 7);
  let count = weeks * days.size;
  let date = addDaysISO(from, weeks * 7);
  for (let i = weeks * 7; i < n; i++) {
    if (days.has(weekdayOf(date))) count++;
    date = addDaysISO(date, 1);
  }
  return count;
}

/** Signed working-day span from `ref` to `date`: the count in [ref, date]
 *  when date ≥ ref (so "due today" reads as 1 available day), negative
 *  looking backward. */
function workingSpan(ref: string, date: string, days: WorkingSet): number {
  if (date >= ref) return countWorkingDays(ref, date, days);
  return -countWorkingDays(date, addDaysISO(ref, -1), days);
}

/** Signed working days BETWEEN two dates (slack): 0 when equal, positive
 *  when `to` is later, negative when already past. */
function workingDaysBetween(
  from: string,
  to: string,
  days: WorkingSet,
): number {
  if (to >= from) return countWorkingDays(addDaysISO(from, 1), to, days);
  return -countWorkingDays(addDaysISO(to, 1), from, days);
}

/** Date of the nth working day counting `refDate` itself as day 1 when it
 *  works (n ≥ 1). Whole-week arithmetic, then a ≤ 2-week walk. */
function nthWorkingDate(refDate: string, n: number, days: WorkingSet): string {
  if (days == null) return addDaysISO(refDate, n - 1);
  // No working day exists: scanning for one would never stop, and `perWeek`
  // below would be 0. There is no honest answer, so return the reference.
  if (days.size === 0) return refDate;
  let date = refDate;
  while (!days.has(weekdayOf(date))) date = addDaysISO(date, 1);
  const perWeek = days.size;
  const weeks = Math.floor((n - 1) / perWeek);
  let rem = (n - 1) % perWeek;
  date = addDaysISO(date, weeks * 7);
  while (rem > 0) {
    date = addDaysISO(date, 1);
    if (days.has(weekdayOf(date))) rem--;
  }
  return date;
}

// ── Cross-project reconciliation (the truth, never a score) ─────────────────

/**
 * The three honest levers a shortfall leaves (docs/PROJECTS.md — the same
 * three the "running past its date" note already offers). Carried as DATA so
 * the surface can render them once, at the moment of commitment, instead of
 * every surface inventing its own wording.
 */
export type ProjectLever = "more-minutes" | "later-date" | "less-scope";

export const PROJECT_LEVERS: readonly ProjectLever[] = [
  "more-minutes",
  "later-date",
  "less-scope",
];

/**
 * Where a project's minutes come from. Two genuinely separate pools, and
 * summing them would invent capacity: `during` work spends the commitment's
 * own penetrable minutes (it happens while you are already there), everything
 * else spends ordinary free time.
 */
export type CapacityPool =
  | { kind: "free" }
  | { kind: "commitment"; id: string }
  /** A recurring goal, by `blockSlug(label)` — where a project that named that
   *  goal (`Project.linkedGoalLabel`) takes its sessions from. Its own pool
   *  because those minutes are NOT in `freeMin`: the free forecast subtracts
   *  every skeleton block, goal blocks included. Keyed by the goal rather than
   *  by one of its blocks, so two sittings of the same practice are one pool
   *  and cannot be claimed by a different goal that merely slugs alike. */
  | { kind: "goal"; id: string };

const poolKey = (p: CapacityPool): string =>
  p.kind === "free" ? "free" : `${p.kind}:${p.id}`;

/**
 * The goal block a linked project would draw from on a given day, or undefined.
 *
 * Only when that day's capacity actually carries the block: a goal that does
 * not run today offers nothing, and bucketing demand into an empty pool would
 * report a shortfall against capacity that was never there. Falling back to
 * `free` in that case is right, because that is exactly where the placer will
 * put the session.
 */
const goalPoolKey = (
  p: Project,
  day: { insideGoal: Record<string, number> },
  wantedMin: number,
): string | undefined => {
  if (!p.linkedGoalLabel) return undefined;
  const slug = blockSlug(p.linkedGoalLabel);
  if (!slug) return undefined;
  const open = day.insideGoal[slug];
  if (open == null) return undefined;
  // The same threshold the PLACER uses, not merely "a key exists". A goal with
  // fewer free minutes than one session needs cannot host the work, so the
  // placer falls through to free time — and a forecast that bucketed the
  // demand here anyway would report the project as wholly squeezed on the very
  // days its session is scheduled without trouble.
  //
  // Close, not identical: this compares SUMMED open minutes where the placer
  // needs a contiguous run, so a goal chopped up by other blocks can pass here
  // and still fail there, sending the work to free time the forecast charged
  // to the goal. It errs toward crediting the goal, which is the direction
  // that under-reports contention rather than inventing it.
  return open >= Math.min(PROJECT_TUNING.sessionMinMin, wantedMin)
    ? slug
    : undefined;
};

/** One project's claim on one day's pool. */
export interface ProjectDemandShare {
  projectId: string;
  wantedMin: number;
  /** What is actually left for it once earlier-dated projects have taken
   *  theirs — the priority order the day itself uses. */
  grantedMin: number;
}

/** What one (weekday, pool) is asked for versus what it holds. */
export interface DayDemand {
  weekday: Weekday;
  pool: CapacityPool;
  capacityMin: number;
  wantedMin: number;
  /**
   * What this day can actually give, once earlier-dated projects have taken
   * theirs.
   *
   * **A forecast for DISPLAY, never a placement instruction.** Nothing in the
   * engine reads it back, and nothing should: acting on it would be Pendi
   * emitting a concrete when/where plan across a whole portfolio, which is the
   * paradigm that produced LOWER commitment than doing nothing
   * (docs/WELLBEING_EVIDENCE.md §4.3 — Dalton & Spiller 2012, threshold three).
   * A person may re-plan six projects deliberately; a surface may not do it
   * for them from this number.
   */
  grantedMin: number;
  /** `wanted − granted`. Zero means this day's promises are honest. */
  shortfallMin: number;
  shares: ProjectDemandShare[];
}

/**
 * What the week was promised versus what it holds.
 *
 * **Truth, not a score** (docs/WELLBEING_EVIDENCE.md §4.4). Showing which
 * projects want the same Tuesday is required — concealing it removes the
 * ability to resolve the conflict while leaving the conflict intact. Turning
 * it into a standing scoreboard is forbidden. So this is returned as data with
 * the levers attached, for a surface to show ONCE at the point of commitment;
 * it is deliberately not a note the day plan repeats every morning, and it is
 * deliberately not a ranking.
 *
 * It also does not re-plan anything. Three projects declared at 90 minutes a
 * day are the person's declaration; quietly scaling them down would be Pendi
 * deciding on their behalf and silently moving every projected finish (§0.0 —
 * the evidence binds our initiative, not their reach). The shortfall is
 * reported; the choice among the three levers stays theirs.
 */
export interface ProjectContention {
  /**
   * Every (weekday, pool) any project wants minutes from, weekday order then
   * pool key — deterministic, and empty when nothing is demanded. This is the
   * required half of §4.4: which projects want the same Tuesday.
   *
   * **Display contract, binding on every consumer: show this ONCE, at the
   * moment of commitment. Never a standing surface, never a ranking.** A
   * persistent roll-up someone lives beside manufactures the perceived goal
   * conflict the meta-analysis measures (r = .30, strongest in adults) without
   * adding anything they can act on.
   */
  days: DayDemand[];
  /** Minutes per week promised beyond what exists. 0 = the week is honest. */
  shortfallMin: number;
  /**
   * Project ids that lost minutes somewhere, **in id order**.
   *
   * Sorted by id and not by magnitude on purpose. This is the one field shaped
   * like something a surface can render as a list with no further work, and a
   * portfolio-wide list ordered "worst first" is a ranking — the forbidden
   * half of §4.4 — however honestly it was derived. Determinism needs nothing
   * more than id order; the magnitude is in `days[].shares`, where reading it
   * means reading which day it was lost on, which is the actionable fact.
   */
  squeezed: string[];
  levers: readonly ProjectLever[];
}

/** "Nothing is contended" — a fresh object every call, because a shared
 *  literal is one consumer's `.days.push()` away from leaking between plans. */
export function emptyContention(): ProjectContention {
  return { days: [], shortfallMin: 0, squeezed: [], levers: PROJECT_LEVERS };
}

/**
 * Reconcile every active project's declared daily budget against what the week
 * actually holds.
 *
 * The priority order is the day's own (earliest target date, then id), so the
 * "granted" column answers the question the day will answer in practice: when
 * Tuesday is tight, who actually gets the minutes. A project with no capacity
 * at all (`headspaceMin: 0`) is not a claimant — it is a closed door, reported
 * by `noHeadspaceNote`, not a competitor for minutes.
 */
export function reconcileProjectBudgets(
  projects: Project[],
  ctx: ProjectCapacityCtx,
): ProjectContention {
  const empty = emptyContention();
  if (!ctx.capacity) return empty;
  const capacity = ctx.capacity;

  const claimants = projects
    .filter((p) => p.status === "active" && !pastDue(p, ctx.refDate))
    .sort((a, b) => {
      const ta = a.targetDate ?? "9999-12-31";
      const tb = b.targetDate ?? "9999-12-31";
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
  if (!claimants.length) return empty;

  const days: DayDemand[] = [];
  const lostBy = new Map<string, number>();

  for (const weekday of WEEKDAY_ORDER) {
    const pools = new Map<
      string,
      {
        pool: CapacityPool;
        capacityMin: number;
        left: number;
        shares: ProjectDemandShare[];
      }
    >();
    for (const p of claimants) {
      const wanted = budgetFor(p, ctx);
      if (wanted <= 0) continue; // a closed door, not a claim
      const set = workingSetFor(p, ctx);
      if (set != null && !set.has(weekday)) continue;
      const pair = pairingOf(p, ctx);
      // Same precedence the placer uses: a `during` pairing outranks a goal
      // link, and a goal link outranks free time. Mirroring it here is the
      // point — a forecast that buckets demand differently from the placer is
      // a number nobody can act on.
      const goalKey = goalPoolKey(p, capacity[weekday], wanted);
      const pool: CapacityPool =
        pair?.timing === "during"
          ? { kind: "commitment", id: pair.commitment.id }
          : goalKey
            ? { kind: "goal", id: goalKey }
            : { kind: "free" };
      const key = poolKey(pool);
      let bucket = pools.get(key);
      if (!bucket) {
        const capacityMin =
          pool.kind === "free"
            ? capacity[weekday].freeMin
            : pool.kind === "commitment"
              ? (capacity[weekday].insideCommitment[pool.id] ?? 0)
              : (capacity[weekday].insideGoal[pool.id] ?? 0);
        bucket = { pool, capacityMin, left: capacityMin, shares: [] };
        pools.set(key, bucket);
      }
      const granted = Math.max(0, Math.min(wanted, bucket.left));
      bucket.left -= granted;
      bucket.shares.push({
        projectId: p.id,
        wantedMin: wanted,
        grantedMin: granted,
      });
      if (granted < wanted) {
        lostBy.set(p.id, (lostBy.get(p.id) ?? 0) + (wanted - granted));
      }
    }
    for (const key of [...pools.keys()].sort()) {
      const b = pools.get(key)!;
      const wantedMin = b.shares.reduce((n, s) => n + s.wantedMin, 0);
      const grantedMin = b.shares.reduce((n, s) => n + s.grantedMin, 0);
      days.push({
        weekday,
        pool: b.pool,
        capacityMin: b.capacityMin,
        wantedMin,
        grantedMin,
        shortfallMin: wantedMin - grantedMin,
        shares: b.shares,
      });
    }
  }

  return {
    days,
    shortfallMin: days.reduce((n, d) => n + d.shortfallMin, 0),
    // By id, never by magnitude — see the field's docstring. A "worst first"
    // order is a portfolio ranking wearing a data hat.
    squeezed: [...lostBy.keys()].sort(),
    levers: PROJECT_LEVERS,
  };
}

// ── Capacity fill: which minutes land on which days ─────────────────────────

interface FillStep {
  step: ProjectStep;
  remainingMin: number;
  sessions: { date: string; minutes: number }[];
}

interface FillResult {
  ordered: ProjectStep[];
  byId: Map<string, ProjectStep>;
  fill: Map<string, FillStep>;
  /** Date the last remaining minute lands on (undefined when nothing remains
   *  or the horizon guard tripped). */
  projectedFinish?: string;
  totalRemainingMin: number;
  cycle: boolean;
}

/** Guard against pathological inputs (a decade of daily sessions is already
 *  far past any honest personal-project horizon). */
const FILL_MAX_WORKING_DAYS = 10_000;

/**
 * Serial fill (the user is one resource): walk working days from `refDate`,
 * filling steps in topological order. Per day, per step, at most
 * `sessionMaxMin`; an allocation under `sessionMinMin` is skipped unless it
 * finishes the step; a following step may take the day's leftover budget
 * (sequential within the day — never interleaved). Steps blocked by an
 * unfinished dependency wait.
 */
function capacityFill(
  project: Project,
  steps: ProjectStep[],
  ctx: ProjectCapacityCtx,
  optimistic?: boolean,
): FillResult {
  const ordered = sortSteps(steps);
  const byId = new Map(steps.map((s) => [s.id, s]));
  const cycle = hasCycle(ordered);
  const budget = budgetFor(project, ctx);
  const days = workingSetFor(project, ctx);
  const sessionFloor = Math.min(PROJECT_TUNING.sessionMinMin, budget);

  const fill = new Map<string, FillStep>();
  const doneInFill = new Set<string>();
  let total = 0;
  for (const s of ordered) {
    const remainingMin = stepRemainingMin(s, optimistic);
    fill.set(s.id, { step: s, remainingMin, sessions: [] });
    if (s.status === "done" || remainingMin <= 0) doneInFill.add(s.id);
    total += remainingMin;
  }
  const totalRemainingMin = total;

  let date = ctx.refDate;
  let worked = 0;
  let projectedFinish: string | undefined;
  // Per-day pins ("exactly N minutes on this date") reserve their minutes so
  // the auto-fill can't eat the effort a future pinned day is owed.
  const pinnedAhead = new Map<string, number>();
  for (const s of ordered) {
    if (!s.dayBudgets) continue;
    let sum = 0;
    for (const [d, m] of Object.entries(s.dayBudgets)) {
      // A pin inside a break is dead: it will never be consumed, so it must
      // never reserve effort either (that would starve the auto-fill forever).
      if (d >= ctx.refDate && !onBreak(s, d)) sum += m;
    }
    if (sum > 0) pinnedAhead.set(s.id, sum);
  }
  // An EMPTY working set means no date will ever be a working day, so the walk
  // below could never terminate: `worked` would stay 0 while `date` marched
  // forward until it left the representable range and threw, taking the whole
  // day plan with it. Before the commitment pairing this was unreachable (the
  // set was either non-empty or null); intersecting the project's own days with
  // its commitment's can genuinely empty it. Nothing schedules, and the caller
  // surfaces WHY as an honest note rather than a project that quietly never
  // moves. `null` still means "every day", which is not the same thing.
  //
  // A NON-POSITIVE BUDGET is the second way that walk never ends, and it
  // arrives through a different door: a commitment declaring
  // `headspaceMin: 0` ("this container hosts no work"). Every day would be a
  // working day, every day would allocate nothing, `total` would never
  // decrease, and the loop would burn all 10,000 iterations to reach the same
  // answer. Same treatment: nothing schedules, `projectedFinish` stays
  // honestly undefined, and the caller says WHY.
  const neverWorks = (days != null && days.size === 0) || budget <= 0;
  while (!neverWorks && total > 0 && worked < FILL_MAX_WORKING_DAYS) {
    if (isWorkingDay(date, days)) {
      worked++;
      let budgetLeft = budget;
      for (const s of ordered) {
        if (budgetLeft <= 0) break;
        const f = fill.get(s.id)!;
        if (doneInFill.has(s.id) || f.remainingMin <= 0) continue;
        // A declared break is absolute — zero minutes, pins included; the
        // step resumes where it left off once the break ends.
        if (onBreak(s, date)) continue;
        const pin = s.dayBudgets?.[date];
        if (pin === 0) continue; // an explicit rest day for this step
        if (pin == null) {
          // Auto-fill days respect the chain and the SNET date; a pinned day
          // is the user's explicit call and skips both gates.
          if (s.dependsOn.some((d) => byId.has(d) && !doneInFill.has(d))) {
            continue; // waiting on an unfinished dependency
          }
          if (s.notBefore && date < s.notBefore) {
            continue; // start-no-earlier-than: the user pushed this later
          }
        }
        if (pin != null && pinnedAhead.has(s.id)) {
          pinnedAhead.set(s.id, Math.max(0, pinnedAhead.get(s.id)! - pin));
        }
        // Effort a future pinned day is owed stays untouchable today.
        const reserved = pin == null ? (pinnedAhead.get(s.id) ?? 0) : 0;
        const spendable = Math.max(0, f.remainingMin - reserved);
        // A pin is the user's declaration, VERBATIM — it clears the shared
        // daily budget and even the step's remaining effort ("I intend to
        // take 120 minutes on this" stands whatever the estimate says); only
        // the bookkeeping of what's left caps at what the step still holds.
        const alloc =
          pin != null
            ? pin
            : Math.min(spendable, budgetLeft, PROJECT_TUNING.sessionMaxMin);
        if (alloc <= 0) continue;
        if (pin == null && alloc < sessionFloor && alloc < spendable) continue; // sliver
        const spent = Math.min(alloc, f.remainingMin);
        f.sessions.push({ date, minutes: alloc });
        f.remainingMin -= spent;
        budgetLeft -= alloc;
        total -= spent;
        if (f.remainingMin <= 0) {
          doneInFill.add(s.id);
          projectedFinish = date;
        } else {
          projectedFinish = date;
        }
      }
    }
    if (total > 0) date = addDaysISO(date, 1);
  }
  if (total > 0) projectedFinish = undefined; // horizon guard tripped

  return { ordered, byId, fill, projectedFinish, totalRemainingMin, cycle };
}

// ── CPM float over the capacity calendar (Kelley & Walker 1959) ─────────────

/** Precedence-only forward/backward passes in working-day units (durations
 *  te / dailyBudget). Returns total float per remaining step. */
function cpmFloats(
  project: Project,
  ordered: ProjectStep[],
  byId: Map<string, ProjectStep>,
  ctx: ProjectCapacityCtx,
  optimistic: boolean | undefined,
  projectedFinish: string | undefined,
): Map<string, number> {
  const budget = budgetFor(project, ctx);
  // No capacity, no schedule. Durations here are effort in WORKING-DAY units
  // (`te / budget`), so a zero budget makes every one of them Infinity — or
  // NaN for a step with nothing left — and every float derived from them
  // inherits it. An empty map is the honest answer: the caller already falls
  // back to Infinity for a missing float, so the candidate order stays
  // deterministic instead of sorting on NaN.
  if (budget <= 0) return new Map<string, number>();
  const days = workingSetFor(project, ctx);
  const remaining = ordered.filter((s) => s.status !== "done");
  const remainingIds = new Set(remaining.map((s) => s.id));
  const dur = new Map(
    remaining.map((s) => [s.id, stepEffortMin(s, optimistic) / budget]),
  );

  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const s of remaining) {
    const start = s.dependsOn.reduce(
      (m, d) => (remainingIds.has(d) ? Math.max(m, ef.get(d) ?? 0) : m),
      0,
    );
    es.set(s.id, start);
    ef.set(s.id, start + (dur.get(s.id) ?? 0));
  }
  const maxEf = remaining.reduce((m, s) => Math.max(m, ef.get(s.id) ?? 0), 0);

  const anchor = project.targetDate
    ? workingSpan(ctx.refDate, project.targetDate, days)
    : projectedFinish != null
      ? workingSpan(ctx.refDate, projectedFinish, days)
      : maxEf;

  const succs = new Map<string, string[]>();
  for (const s of remaining) {
    for (const d of s.dependsOn) {
      if (!remainingIds.has(d)) continue;
      succs.set(d, [...(succs.get(d) ?? []), s.id]);
    }
  }

  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (const s of [...remaining].reverse()) {
    let late = (succs.get(s.id) ?? []).reduce(
      (m, id) => Math.min(m, ls.get(id) ?? anchor),
      anchor,
    );
    if (s.targetDate) {
      late = Math.min(late, workingSpan(ctx.refDate, s.targetDate, days));
    }
    lf.set(s.id, late);
    ls.set(s.id, late - (dur.get(s.id) ?? 0));
  }

  const tf = new Map<string, number>();
  for (const s of remaining) {
    tf.set(s.id, (ls.get(s.id) ?? 0) - (es.get(s.id) ?? 0));
  }
  return tf;
}

// ── Pooled buffer + fever health (CCPM; Geekie & Steyn 2008) ─────────────────

/** PB = clamp(√(Σ SM²) + 0.15·CC, 0.25·CC, 0.50·CC), minutes. */
function bufferMin(remaining: ProjectStep[], optimistic?: boolean): number {
  const cc = remaining.reduce((n, s) => n + stepEffortMin(s, optimistic), 0);
  if (cc <= 0) return 0;
  const sumSq = remaining.reduce(
    (n, s) => n + stepSafetyMin(s, optimistic) ** 2,
    0,
  );
  const raw = Math.sqrt(sumSq) + PROJECT_TUNING.bufferBiasRatio * cc;
  return Math.min(
    PROJECT_TUNING.bufferCapRatio * cc,
    Math.max(PROJECT_TUNING.bufferFloorRatio * cc, raw),
  );
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

// ── Seeded Monte Carlo (mulberry32 over FNV-1a — pure, platform-stable) ─────

/** FNV-1a 32-bit over a string. */
function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — tiny, seedable, uniform in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Triangular(a, m, b) by inverse CDF — needs only `sqrt`, which is correctly
 *  rounded per IEEE-754, so the same seed is byte-identical everywhere. */
function sampleTriangular(u: number, a: number, m: number, b: number): number {
  if (b <= a) return a;
  const fc = (m - a) / (b - a);
  return u < fc
    ? a + Math.sqrt(u * (b - a) * (m - a))
    : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}

/** Seeded Monte Carlo over the remaining steps → P50/P85 finish dates. */
function monteCarloFinish(
  project: Project,
  remaining: ProjectStep[],
  ctx: ProjectCapacityCtx,
  optimistic?: boolean,
): { p50: string; p85: string } | null {
  if (!remaining.length) return null;
  const budget = budgetFor(project, ctx);
  // A container that hosts no work has no finish to simulate. Sampling anyway
  // divides by zero: `ceil(total / 0)` is Infinity, and `nthWorkingDate` walks
  // Infinity days into an invalid date. No range is the honest output.
  if (budget <= 0) return null;
  const days = workingSetFor(project, ctx);
  const triples = [...remaining]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((s) => effortTriple(s, optimistic));
  const signature =
    `${project.id}|${ctx.refDate}|` +
    [...remaining]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((s, i) => {
        const t = triples[i];
        return `${s.id}:${t.o}:${t.m}:${t.p}`;
      })
      .join("|");
  const rand = mulberry32(fnv1a(signature));

  const n = PROJECT_TUNING.mcIterations;
  const dayCounts = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let total = 0;
    for (const t of triples) total += sampleTriangular(rand(), t.o, t.m, t.p);
    dayCounts[i] = Math.max(1, Math.ceil(total / budget));
  }
  dayCounts.sort((a, b) => a - b);
  return {
    p50: nthWorkingDate(ctx.refDate, dayCounts[Math.floor(0.5 * n)], days),
    p85: nthWorkingDate(ctx.refDate, dayCounts[Math.floor(0.85 * n)], days),
  };
}

// ── The computed schedule (never stored — recomputed like a day plan) ────────

interface ScheduleCore {
  fill: FillResult;
  stepPlans: ProjectStepPlan[];
  bufferDays: number;
  bufferConsumedPct: number;
  chainCompletePct: number;
  health: ProjectHealth;
  notes: string[];
  minFloat: number | null;
}

function scheduleCore(
  project: Project,
  steps: ProjectStep[],
  ctx: ProjectCapacityCtx,
  optimistic?: boolean,
): ScheduleCore {
  const fill = capacityFill(project, steps, ctx, optimistic);
  const { ordered, byId, projectedFinish } = fill;
  const budget = budgetFor(project, ctx);
  const days = workingSetFor(project, ctx);
  const remaining = ordered.filter((s) => s.status !== "done");
  const tf = cpmFloats(
    project,
    ordered,
    byId,
    ctx,
    optimistic,
    projectedFinish,
  );

  const stepPlans: ProjectStepPlan[] = ordered.map((s) => {
    const f = fill.fill.get(s.id)!;
    const done = s.status === "done";
    const slack = tf.get(s.id);
    return {
      stepId: s.id,
      effortMin: stepEffortMin(s, optimistic),
      remainingMin: stepRemainingMin(s, optimistic),
      ...(done || slack == null ? {} : { slackDays: round2(slack) }),
      critical: !done && slack != null && slack <= 1e-9,
      blocked: !done && stepBlocked(s, byId),
      ...(f.sessions.length
        ? {
            plannedStart: f.sessions[0].date,
            plannedFinish: f.sessions[f.sessions.length - 1].date,
          }
        : {}),
      sessions: f.sessions,
    };
  });

  // Earned progress: a done step earns its BUDGETED te, never its logged
  // minutes (NASA/SP-2018-599).
  const totalTe = ordered.reduce((n, s) => n + stepEffortMin(s, optimistic), 0);
  const doneTe = ordered.reduce(
    (n, s) => n + (s.status === "done" ? stepEffortMin(s, optimistic) : 0),
    0,
  );
  const pc = totalTe > 0 ? doneTe / totalTe : 0;

  const pbMin = bufferMin(remaining, optimistic);
  const bufferDays = budget > 0 ? pbMin / budget : 0;

  const minFloat = remaining.length
    ? remaining.reduce(
        (m, s) => Math.min(m, tf.get(s.id) ?? Infinity),
        Infinity,
      )
    : null;

  // Fever chart. Without a target there is nothing to miss BY DESIGN — the
  // engine reports only the projected finish.
  let health: ProjectHealth = "on-track";
  let bc = 0;
  if (ordered.length > 0 && remaining.length === 0) {
    health = "done";
  } else if (project.targetDate && projectedFinish && bufferDays > 0) {
    if (projectedFinish > project.targetDate) {
      health = "behind";
      const slackDays = workingDaysBetween(
        projectedFinish,
        project.targetDate,
        days,
      );
      bc = 1 - slackDays / bufferDays;
    } else {
      const slackDays = workingDaysBetween(
        projectedFinish,
        project.targetDate,
        days,
      );
      bc = 1 - slackDays / bufferDays;
      health =
        slackDays >= bufferDays
          ? "ahead"
          : bc <= Math.max(1 / 3, pc)
            ? "on-track"
            : bc <= Math.max(2 / 3, pc + 1 / 3)
              ? "at-risk"
              : "behind";
    }
  }

  const notes: string[] = [];
  if (fill.cycle) {
    notes.push(
      "Some steps depend on each other in a loop, so they were ordered by their list position instead. Worth a quick look at the dependencies.",
    );
  }
  const noDaysPair = pairingLeavesNoDays(project, ctx)
    ? pairingOf(project, ctx)
    : undefined;
  if (noDaysPair) {
    notes.push(noOverlapNote(project, noDaysPair.commitment.label));
  }
  const closedPair = hostsNoWork(project, ctx)
    ? pairingOf(project, ctx)
    : undefined;
  if (closedPair) {
    notes.push(noHeadspaceNote(project, closedPair.commitment.label));
  } else {
    // The clamp, said out loud. A declared `headspaceMin` silently halving a
    // budget the person typed is the same move this module refuses to make
    // across projects, and docs/PROJECTS.md promises of the span cap that
    // "the cap is never silent". Only when it actually BITES — a budget that
    // already fits changes nothing and deserves no words.
    const clamped = headspaceClampOf(project, ctx);
    if (clamped) {
      notes.push(
        headspaceClampNote(
          project,
          clamped.commitment.label,
          clamped.askedMin,
          clamped.effectiveMin,
        ),
      );
    }
  }
  if (health === "behind" || (minFloat != null && minFloat < 0)) {
    notes.push(
      `${project.title} is running past its date. Three honest levers, and any one of them works: a few more minutes per day, a later date, or a little less scope.`,
    );
  } else if (health === "at-risk") {
    notes.push(
      `${project.title} is leaning on its buffer a bit. A steady session soon keeps things comfortable, no heroics needed.`,
    );
  }

  return {
    fill,
    stepPlans,
    bufferDays: round2(bufferDays),
    bufferConsumedPct: Math.max(0, round3(bc)),
    chainCompletePct: round3(pc),
    health,
    notes,
    minFloat: minFloat === Infinity ? null : minFloat,
  };
}

/**
 * The full computed schedule: capacity-filled sessions, CPM float, the pooled
 * buffer and fever health, and the seeded Monte Carlo P50/P85 finish range.
 * Pure and stateless — recomputed on every read, so replanning is free and
 * the baseline can never go stale.
 */
export function computeProjectSchedule(
  project: Project,
  steps: ProjectStep[],
  rawCtx: ProjectCapacityCtx,
  opts: { optimistic?: boolean } = {},
): ProjectSchedule {
  const ctx = resolvedCtx(rawCtx);
  const core = scheduleCore(project, steps, ctx, opts.optimistic);
  const remaining = core.fill.ordered.filter((s) => s.status !== "done");
  const mc = monteCarloFinish(project, remaining, ctx, opts.optimistic);
  return {
    projectId: project.id,
    steps: core.stepPlans,
    ...(core.fill.projectedFinish
      ? { projectedFinish: core.fill.projectedFinish }
      : {}),
    ...(mc ? { finishP50: mc.p50, finishP85: mc.p85 } : {}),
    totalRemainingMin: core.fill.totalRemainingMin,
    bufferDays: core.bufferDays,
    bufferConsumedPct: core.bufferConsumedPct,
    chainCompletePct: core.chainCompletePct,
    health: core.health,
    notes: core.notes,
  };
}

/** The cheap health read (capacity fill + fever, no Monte Carlo) — for list
 *  rows, fulfillment and prompt context, where the range isn't needed. */
export function projectHealthFor(
  project: Project,
  steps: ProjectStep[],
  ctx: ProjectCapacityCtx,
  opts: { optimistic?: boolean } = {},
): ProjectHealth {
  return scheduleCore(project, steps, resolvedCtx(ctx), opts.optimistic).health;
}

/** List-row vitals: the project plus its computed schedule summary. */
export function computeProjectListItem(
  project: Project,
  steps: ProjectStep[],
  ctx: ProjectCapacityCtx,
): ProjectListItem {
  const schedule = computeProjectSchedule(project, steps, ctx);
  let nextSession: { date: string; minutes: number } | undefined;
  for (const plan of schedule.steps) {
    for (const sess of plan.sessions) {
      if (!nextSession || sess.date < nextSession.date) nextSession = sess;
    }
  }
  return {
    project,
    stepsTotal: steps.length,
    stepsDone: steps.filter((s) => s.status === "done").length,
    remainingMin: schedule.totalRemainingMin,
    health: schedule.health,
    ...(schedule.projectedFinish
      ? { projectedFinish: schedule.projectedFinish }
      : {}),
    ...(nextSession ? { nextSession } : {}),
  };
}

// ── Which project gets today's session (WSJF + EDD; Smith 1956) ─────────────

interface DayCandidate {
  project: Project;
  step: ProjectStep;
  score: number;
  tardy: boolean;
  target: string;
  staleDays: number;
  /** No startable step of mine exists — `step` is the next one WAITING on
   *  unfinished dependencies. It still claims its place in the day's ideal
   *  shape (marked, never silently dissolved into free time). */
  waiting: boolean;
}

/** Days since the project's last log entry — anti-starvation tiebreak; an
 *  untouched project reads as infinitely stale. */
function staleDaysOf(project: Project, date: string): number {
  let last: string | null = null;
  for (const e of project.log) {
    const day = e.at.slice(0, 10);
    if (last == null || day > last) last = day;
  }
  return last == null ? Infinity : daysBetweenISO(last, date);
}

function rankTodayProjects(
  projects: Project[],
  stepsByProject: Record<string, ProjectStep[]>,
  date: string,
  mine?: (s: ProjectStep) => boolean,
  commitments?: Commitment[],
  profile?: OnboardingProfile,
): DayCandidate[] {
  const refMs = dayReferenceMs(date);
  const candidates: DayCandidate[] = [];
  // One frame for the whole ranking. Hoisted out of the loop below because the
  // forecast is a property of the WEEK, not of any one project — building it
  // per project would recompute the same answer once per candidate.
  const ctx = resolvedCtx({
    refDate: date,
    ...(commitments ? { commitments } : {}),
    ...(profile ? { profile } : {}),
  });
  for (const p of projects) {
    // Past-due active projects are auto-archived (derived): the engine stops
    // placing sessions until the user gives a new date or a decision.
    if (p.status !== "active" || pastDue(p, date)) continue;
    const steps = stepsByProject[p.id] ?? [];
    const byId = new Map(steps.map((s) => [s.id, s]));
    // In a group project, MY day places MY workstream: steps assigned to me
    // (or unassigned ones when I'm the scheduler — the caller's predicate
    // decides). Blocking still reads the FULL chain, so a step waiting on a
    // teammate's unfinished work never jumps the queue.
    const deferred = (s: ProjectStep) =>
      (s.notBefore != null && date < s.notBefore) || onBreak(s, date);
    const open = steps.filter(
      (s) =>
        s.status !== "done" &&
        !stepBlocked(s, byId) &&
        !deferred(s) &&
        (mine?.(s) ?? true),
    );
    // Nothing of mine is startable: fall back to my next WAITING step, so
    // the day still shows where the engagement sits (the ideal shape),
    // honestly marked as blocked rather than surrendered to free time.
    const waitingPool = open.length
      ? []
      : steps.filter(
          (s) => s.status !== "done" && !deferred(s) && (mine?.(s) ?? true),
        );
    if (!open.length && !waitingPool.length) continue;

    // A container that hosts no work can never be today's project: there is
    // nowhere for the session to go. Same class as an empty working-day set —
    // the detail view explains it (`noHeadspaceNote`); the day just doesn't
    // pretend otherwise.
    const budget = budgetFor(p, ctx);
    if (budget <= 0) continue;
    const fill = capacityFill(p, steps, ctx);
    const tf = cpmFloats(
      p,
      fill.ordered,
      byId,
      ctx,
      undefined,
      fill.projectedFinish,
    );
    // Within the project: the first unblocked step in topological order,
    // least slack first (the chain that can least afford to wait).
    const pos = new Map(fill.ordered.map((s, i) => [s.id, i]));
    const waiting = !open.length;
    // Startable work: least slack first (the chain that can least afford to
    // wait). A WAITING placeholder instead shows the NEXT thing in plan
    // order — "what I'd be doing now" is the ideal day's honest answer.
    const step = waiting
      ? [...waitingPool].sort(
          (a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0),
        )[0]
      : [...open].sort((a, b) => {
          const fa = tf.get(a.id) ?? Infinity;
          const fb = tf.get(b.id) ?? Infinity;
          if (fa !== fb) return fa - fb;
          return (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0);
        })[0];

    const remainingDays = fill.totalRemainingMin / budget;
    const score =
      urgencyScore({
        deadlineMs: todoDeadlineMs(p.targetDate),
        referenceMs: refMs,
      }) / Math.max(1, remainingDays);
    const tardy =
      p.targetDate != null &&
      fill.projectedFinish != null &&
      fill.projectedFinish > p.targetDate;
    candidates.push({
      project: p,
      step,
      score,
      tardy,
      target: p.targetDate ?? "9999-12-31",
      staleDays: staleDaysOf(p, date),
      waiting,
    });
  }

  // EDD override: any candidate projected past its date sorts by earliest
  // deadline FIRST (EDD minimizes maximum tardiness); the rest ride WSJF.
  return candidates.sort((a, b) => {
    // Real, startable work always outranks a waiting placeholder.
    if (a.waiting !== b.waiting) return a.waiting ? 1 : -1;
    if (a.tardy !== b.tardy) return a.tardy ? -1 : 1;
    if (a.tardy && b.tardy) {
      if (a.target !== b.target) return a.target < b.target ? -1 : 1;
    } else if (a.score !== b.score) {
      return b.score - a.score;
    }
    if (a.target !== b.target) return a.target < b.target ? -1 : 1;
    if (a.staleDays !== b.staleDays) return b.staleDays - a.staleDays;
    return a.project.id < b.project.id ? -1 : 1;
  });
}

/** The one project (and its next step) that should get today's session, or
 *  null when nothing is active and unblocked. */
export function pickTodayProject(
  projects: Project[],
  stepsByProject: Record<string, ProjectStep[]>,
  date: string,
  mine?: (s: ProjectStep) => boolean,
  /** The user's commitments — a paired project is only picked on the days its
   *  commitment actually runs. Omit and every project reads as personal. */
  commitments?: Commitment[],
  /** The person. Given one, the pick reads the SAME weekly capacity forecast
   *  the day plan does, so the two can never name different projects for
   *  different reasons. Omit and the default daily budget is used, exactly as
   *  before — additive, but a different answer; prefer passing it. */
  profile?: OnboardingProfile,
): {
  project: Project;
  step: ProjectStep;
  waiting: boolean;
  blockers: string[];
} | null {
  const ranked = rankTodayProjects(
    projects,
    stepsByProject,
    date,
    mine,
    commitments,
    profile,
  );
  if (!ranked.length) return null;
  const { project, step, waiting } = ranked[0];
  const byId = new Map(
    (stepsByProject[project.id] ?? []).map((s) => [s.id, s]),
  );
  const blockers = waiting
    ? step.dependsOn
        .map((d) => byId.get(d))
        .filter((d): d is ProjectStep => d != null && d.status !== "done")
        .map((d) => d.title)
    : [];
  return { project, step, waiting, blockers };
}

// ── Placing the day's sessions (the ideal timeline, mirrored onto the day) ──

const durOf = (b: PlanBlock): number => {
  const s = minutesOfISO(b.start);
  const e = minutesOfISO(b.end);
  return e >= s ? e - s : e + 1440 - s;
};

export interface ProjectPlacementOpts {
  /** The real "today" anchoring the fill (defaults to `date`) — a future
   *  day's plan shows THAT day's planned sessions, never a fresh restart. */
  refDate?: string;
  /** Whose steps land on this day (group projects) — absent = every step. */
  mine?: (s: ProjectStep) => boolean;
  /** Member-parallel session windows per project id (group projects): the
   *  allocation's walk, preferred over the single-resource fill so the day
   *  and the project timeline can never disagree. */
  allocWindows?: Record<string, NonNullable<ProjectAllocation["windows"]>>;
  /** Override patches by block uid (`modify` AND legacy `add` ops both land
   *  here): a project block is always placed from the timeline's sessions,
   *  then patched with the user's explicit hand (position, outcome, legacy
   *  minutes) — never materialized twice. */
  patches?: ReadonlyMap<string, OverridePatch>;
  /** The weekly capacity forecast, when the caller already holds one. Omitted,
   *  it is derived from the profile — correct either way, just one extra
   *  skeleton build. */
  capacity?: WeeklyCapacity;
}

export interface ProjectPlacementResult {
  blocks: PlanBlock[];
  notes: string[];
  /**
   * What the week was promised versus what it holds — DATA, deliberately not a
   * note (docs/WELLBEING_EVIDENCE.md §4.4: cross-project truth, never a
   * cross-project score, and never a standing scoreboard the person lives
   * beside). The day plan does not repeat it every morning; a surface shows it
   * once, at the moment of commitment, with `levers` attached.
   */
  contention: ProjectContention;
}

/**
 * Place EVERY session the ideal timeline plans for `date` into the day —
 * one block per (project, step) session, exactly what the project timeline
 * shows (docs/PROJECTS.md). Accepted work reserves its time whether the step
 * is blocked today or starts far in the future: the plan is recomputed on
 * every read, so any change to assignments or dates simply reflows every
 * member's days. A step is dismissable for a day via the ordinary `exclude`
 * override on its uid; a per-day pin (`dayBudgets`) is the duration's truth.
 */
export function placeProjectBlocks(
  blocks: PlanBlock[],
  profile: OnboardingProfile,
  date: string,
  curve: number[],
  effectiveSleepMin: number,
  projects: Project[],
  stepsByProject: Record<string, ProjectStep[]>,
  excluded: ReadonlySet<string> = new Set(),
  opts: ProjectPlacementOpts = {},
): ProjectPlacementResult {
  const placed: PlanBlock[] = [];
  const notes: string[] = [];
  let contention = emptyContention();
  const refDate = opts.refDate ?? date;
  if (!projects.length) return { blocks: placed, notes, contention };

  const optimistic = profile.focusStyle?.timeSense === "optimistic";

  // The ideal timeline runs forward from the real today. A PAST day holds
  // history, never fresh reservations: the user's own recorded hand (moved /
  // resized / done-marked blocks, per-day pins) is re-rendered from the
  // patches and pins, so a done-mark or an edited session survives the day
  // rolling over.
  if (date < refDate) {
    const seen = new Set<string>();
    for (const p of projects) {
      for (const s of stepsByProject[p.id] ?? []) {
        const uid = projectUid(p.id, s.id);
        if (seen.has(uid) || excluded.has(uid)) continue;
        seen.add(uid);
        if (blocks.some((b) => b.uid === uid)) continue;
        const patch = opts.patches?.get(uid);
        // A pin inside a declared break never landed — it isn't history.
        const pin = onBreak(s, date) ? undefined : s.dayBudgets?.[date];
        if (!patch && (pin == null || pin <= 0)) continue;
        const minutes = Math.max(
          5,
          pin != null && pin > 0
            ? pin
            : (patch?.durationMin ?? PROJECT_TUNING.sessionMinMin),
        );
        const [h, m] = (patch?.startLocal ?? "12:00").split(":").map(Number);
        const startMin = (h % 24) * 60 + m;
        const dur = Math.min(minutes, 1440 - startMin);
        placed.push({
          id: `${date}-${uid}`,
          uid,
          recurring: false,
          title: patch?.title ?? s.title,
          start: isoAt(date, startMin),
          end: isoAt(date, startMin + dur),
          kind: patch?.kind ?? "work",
          energy: patch?.energy ?? bandFor(energyAt(curve, startMin % 1440)),
          recommendation: "",
          activityType: patch?.activityType ?? "focus",
          interest: p.title,
          energyRequirement: 0.7,
          expectedEnergyDelta: defaultDelta(patch?.activityType ?? "focus"),
          value: 0.8,
          natures: patch?.natures ?? p.nature ?? ["obligation"],
          ...(patch?.appeal
            ? { appeal: patch.appeal }
            : s.appeal
              ? { appeal: s.appeal }
              : {}),
          ...(patch?.outcome ? { outcome: patch.outcome } : {}),
        });
      }
    }
    return { blocks: placed, notes, contention };
  }

  interface Placement {
    project: Project;
    step: ProjectStep;
    uid: string;
    minutes: number;
    pinned: boolean;
    blockedNow: boolean;
    blockers: string[];
    /** The commitment span this session must land inside, when the project is
     *  paired `during`. Absent for personal and `around` work, which sweeps the
     *  ordinary free window. */
    inside?: Commitment;
    /**
     * The uid of a block on TODAY's plan this session prefers to sit inside —
     * the block for the recurring goal the project named
     * (`Project.linkedGoalLabel`).
     *
     * A PREFERENCE, not a window. `inside` above is a constraint: a `during`
     * session that does not fit its commitment is dropped, because there is
     * nowhere else it belongs. This one falls through to the ordinary free
     * sweep whenever the goal has no block today or its block has no room, so
     * naming a goal can only ever move work somewhere better — never lose it.
     *
     * The UID and not the span: the waking frame (`unfold`) is not built until
     * the sweep, and a span measured in the wrong frame would place work in a
     * plausible but wrong place rather than fail loudly.
     */
    insideBlockUid?: string;
  }
  const placements: Placement[] = [];
  // Earliest target date first — when the day is tight, the project that can
  // least afford to wait gets the best slot.
  const candidates = projects
    .filter((p) => p.status === "active" && !pastDue(p, refDate))
    .sort((a, b) => {
      const ta = a.targetDate ?? "9999-12-31";
      const tb = b.targetDate ?? "9999-12-31";
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
  // Pairings resolve against the profile's own commitments, so the day and the
  // project timeline read the SAME capacity calendar (a paired project only
  // has sessions on days its commitment runs).
  // …and against the weekly capacity forecast, so the per-day budget is what
  // the week actually holds rather than a 60-minute constant. The caller
  // passes its own when it already has one (`expandSchedule` forecasts from
  // the RESOLVED schedule, which is the truer skeleton and free — it holds
  // those blocks already); otherwise we derive it from the profile.
  const capacity = opts.capacity ?? weeklyCapacity(profile);
  const capacityCtx: ProjectCapacityCtx = ctxFromCapacity(
    refDate,
    capacity,
    profile.commitments,
    profile,
  );
  // The honest cross-project answer, computed once. It does not gate anything
  // and it does not re-plan: three projects declared at 90 minutes a day are
  // the person's declaration, and quietly scaling them would move every
  // projected finish without asking. The day still places what fits; this says
  // what the week was promised beyond it, for a surface to raise once.
  //
  // Eager, though nothing consumes it yet (`GeneratedDayPlan` has no field for
  // it, so `expandSchedule` drops it — tracked in #180). It is a 7-day sweep
  // over the project list on a forecast already in hand, ~20 µs beside a day
  // plan that costs milliseconds. A lazy getter would buy nothing measurable
  // and would make the result type stateful, which is worse than the waste.
  contention = reconcileProjectBudgets(projects, capacityCtx);
  for (const p of candidates) {
    const steps = stepsByProject[p.id] ?? [];
    if (!steps.length) continue;
    const byId = new Map(steps.map((s) => [s.id, s]));
    const windows = opts.allocWindows?.[p.id];
    const pair = pairingOf(p, capacityCtx);
    // Paired to days it can never work: say so once, here, instead of leaving a
    // project that simply never appears and never explains itself.
    if (pair && pairingLeavesNoDays(p, capacityCtx)) {
      notes.push(noOverlapNote(p, pair.commitment.label));
      continue;
    }
    // Paired INSIDE a commitment that declares no penetrable minutes. The days
    // exist; the room inside them does not. Place nothing, and say nothing:
    // the explanation lives in the project's own view (`noHeadspaceNote`),
    // because a declaration repeated back every morning is a nudge to undo it
    // (docs/WELLBEING_EVIDENCE.md §4.5), not information.
    if (pair && hostsNoWork(p, capacityCtx)) continue;
    // A `during` project's sessions belong to the commitment's own hours; on a
    // date the commitment does not run, that span does not exist, so its work
    // has nowhere to be (the fill already agrees — the day isn't a working one).
    const inside =
      pair?.timing === "during" &&
      (pair.commitment.days ?? []).includes(weekdayOf(date))
        ? pair.commitment
        : undefined;
    /**
     * The block for the goal this project says it is a kind of, on this day.
     *
     * Matched on `PlanBlock.goal`, which carries the goal's LABEL — the same
     * key `Pursuit.linkedGoalLabel` uses, because `profile.goals` are labelled
     * rows and not entities with stable ids. Unmatched (renamed goal, no
     * session today, project never linked) is the ordinary case and means
     * "no host", never an error.
     *
     * A `during` pairing wins outright: it is a statement about whose hours
     * the work spends, which is a stronger and more consequential claim than
     * what kind of activity it resembles. Only unpaired work looks for a goal.
     */
    const insideBlockUid = (() => {
      if (inside || !p.linkedGoalLabel) return undefined;
      // Identified by UID, because `PlanBlock` does not carry the goal label —
      // `goal` lives on the recurring template, not on the resolved block.
      // A goal's block is `goal-<slug>` (or `goal-<slug>-<n>` for a second
      // sitting), so the match is exact-or-numeric-suffix and never a bare
      // prefix: "Digital art" would otherwise also claim "Digital art extra".
      const slug = blockSlug(p.linkedGoalLabel);
      // An empty slug matches every goal whose label has no Latin letters or
      // digits at all — "日本語", "+++" — so for a CJK, Cyrillic or Arabic user
      // EVERY goal block is `goal-`, and the link would grab whichever came
      // first. No host is the honest answer; the path already degrades to
      // ordinary placement. (The real fix belongs in `blockSlug`; this is the
      // first code that matches on it, so it is the first that can be hurt.)
      if (!slug) return undefined;
      const base = `goal-${slug}`;
      // EXACT first, suffixed only if no exact block exists. `goal-<slug>-<n>`
      // is the second-sitting convention, but a goal LABELLED "Digital art 2"
      // slugs to exactly that, so a link to "Digital art" would silently claim
      // a different goal the person never named — the one thing this feature
      // must never do. Preferring the exact block means the ambiguous form is
      // consulted only when the unambiguous one is absent, and the title check
      // keeps a same-slug impostor out even then.
      const exact = blocks.find((b) => b.uid === base);
      if (exact?.uid) return exact.uid;
      const suffixed = new RegExp(`^${base}-\\d+$`);
      return blocks.find(
        (b) => !!b.uid && suffixed.test(b.uid) && blockSlug(b.title) === slug,
      )?.uid;
    })();
    // The fill is always computed: it is the per-step FALLBACK when the
    // allocation omitted a step (a skill nobody covers), mirroring the
    // detail view's overlay so the two surfaces list the same dates.
    const fill = capacityFill(p, steps, capacityCtx, optimistic);
    for (const s of fill.ordered) {
      if (s.status === "done" || !(opts.mine?.(s) ?? true)) continue;
      const sessions =
        windows?.[s.id]?.sessions ?? fill.fill.get(s.id)?.sessions ?? [];
      const minutes = sessions.find((x) => x.date === date)?.minutes ?? 0;
      if (minutes <= 0) continue;
      const uid = projectUid(p.id, s.id);
      if (excluded.has(uid)) continue;
      if (blocks.some((b) => b.uid === uid)) continue;
      const blockedNow = stepBlocked(s, byId);
      placements.push({
        project: p,
        step: s,
        uid,
        minutes,
        pinned: s.dayBudgets?.[date] != null,
        blockedNow,
        blockers: blockedNow
          ? s.dependsOn
              .map((d) => byId.get(d))
              .filter((d): d is ProjectStep => d != null && d.status !== "done")
              .map((d) => d.title)
          : [],
        ...(inside ? { inside } : {}),
        ...(insideBlockUid ? { insideBlockUid } : {}),
      });
    }
  }
  if (!placements.length) return { blocks: placed, notes, contention };

  // Daytime free-window sweep (the placePursuitBlock obligation path):
  // deadline work runs at waking-day energy, leaving the evening intact.
  const { wake, sleep, unfold } = awakeWindow(profile);
  const L = sleep - wake;
  const from = wake + Math.round(L * 0.2);
  const until = Math.min(effectiveSleepMin, sleep + 120) - 15; // wind-down rim
  let trimmed = false;
  const dropped: string[] = [];
  // Sessions placed INSIDE a commitment, by uid — their minutes are already
  // counted in the commitment's own block, so the obligated-ceiling tally must
  // not bill them twice (see the note below).
  const insideUids = new Set<string>();
  /**
   * Sessions that landed inside a GOAL's block, session uid → host block uid.
   *
   * Same double-billing rule as `insideUids`: those minutes already belong to
   * the goal's own block, so counting them again as free time would invent
   * capacity nobody has. Carries the host uid as well because that IS the
   * answer for `parentUid` — a single block identified by uid, so unlike a
   * commitment (which may be split around lunch, and may share its label with
   * another job) there is nothing to re-derive by time.
   */
  const hostedUids = new Map<string, string>();

  /** The commitment's own span on this date, in the waking frame. */
  const spanOf = (c: Commitment): [number, number] => {
    const s = unfold(parseClock(c.start ?? "09:00"));
    return [s, s + commitmentSpanMin(c)];
  };

  /** A block's span in the waking frame (min 5 minutes, as elsewhere here). */
  const blockSpan = (b: PlanBlock): [number, number] => {
    const bs = unfold(minutesOfISO(b.start));
    return [bs, Math.max(bs + 5, unfold(minutesOfISO(b.end)))];
  };

  // Today's commitments, placed. The one frame both containment questions
  // below resolve against — which commitment a block IS, never merely which
  // one it happens to sit inside.
  const commitSpans = commitmentSpansOn(
    profile.commitments ?? [],
    weekdayOf(date),
    unfold,
  );

  /**
   * Does `b` render a piece of `c` ITSELF, rather than something merely
   * sitting inside it?
   *
   * Delegates to `commitmentOfBlock` (capacity.ts), which resolves the block
   * against ALL of the person's commitments rather than testing one at a time.
   * That distinction is the whole point: two commitments can share a label
   * ("Work" at each of two jobs), and a one-at-a-time containment + label test
   * reads the shorter one as a segment of the longer one — so it stops being
   * an obstacle to work placed in the longer one, and steals the parent name.
   * Identity is still TIME, never uid spelling.
   */
  const isOwnSegment = (c: Commitment, b: PlanBlock): boolean => {
    if (!b.uid?.startsWith("commit-")) return false;
    const [bs, be] = blockSpan(b);
    return commitmentOfBlock(commitSpans, bs, be, b.title)?.id === c.id;
  };

  /**
   * Busy intervals as seen by a session that belongs INSIDE `c`. The
   * commitment's own block is the container being carved up, so it is not an
   * obstacle to its own work — but everything else inside it still is. Lunch
   * (which splits the span), a meeting, an earlier session of the same project:
   * all stay busy, so sessions stack sequentially down the commitment instead
   * of landing on top of each other.
   */
  const busyInside = (c: Commitment, all: PlanBlock[]) => {
    const [cs, ce] = spanOf(c);
    return busyIntervalsOf(
      all.filter((b) => {
        if (!b.uid?.startsWith("commit-")) return true;
        const [bs, be] = blockSpan(b);
        // A commitment that CONTAINS the paired span is not an obstacle
        // either: pair to that standup and the surrounding workday is not in
        // the way — you are at both at once. Without this the enclosing block
        // saturates the span and the session is dropped every single day.
        const isContainer = bs <= cs && be >= ce;
        return !(isContainer || isOwnSegment(c, b));
      }),
      unfold,
    );
  };

  /**
   * The uid of the block this session sits inside, when the day's timeline
   * carries one — {@link PlanBlock.parentUid}, which is what lets a surface
   * render a `during` session as a CHILD of its commitment instead of two
   * blocks colliding in adjacent lanes.
   *
   * Reuses the same by-TIME identification as `busyInside`, and stays a HINT:
   * the commitment may be split around lunch so no single segment covers the
   * session, dragged out from under it, or absent from this day entirely.
   * Every one of those returns undefined. Never an error, never a gate.
   */
  const containerUidOf = (
    c: Commitment,
    all: PlanBlock[],
    startMin: number,
    endMin: number,
  ): string | undefined => {
    let best: { uid: string; span: number } | undefined;
    for (const b of all) {
      if (!b.uid || !isOwnSegment(c, b)) continue;
      const [bs, be] = blockSpan(b);
      if (bs > startMin || be < endMin) continue;
      const span = be - bs;
      // Tightest container wins; uid order breaks a tie, so two identical
      // segments can never make the answer depend on array order.
      if (
        !best ||
        span < best.span ||
        (span === best.span && b.uid < best.uid)
      ) {
        best = { uid: b.uid, span };
      }
    }
    return best?.uid;
  };

  // User-positioned blocks land FIRST, so the free-slot sweep for the auto
  // placements already sees their intervals as busy and never stacks an auto
  // session on top of a spot the user explicitly chose.
  const orderedPlacements = [
    ...placements.filter((pl) => opts.patches?.get(pl.uid)?.startLocal != null),
    ...placements.filter((pl) => opts.patches?.get(pl.uid)?.startLocal == null),
  ];
  for (const pl of orderedPlacements) {
    const patch = opts.patches?.get(pl.uid);
    // Duration truth: a pinned day IS the declaration (the fill already
    // carries it); otherwise an override's explicit minutes win over the
    // fill's auto allocation.
    const wanted = Math.max(
      5,
      pl.pinned ? pl.minutes : (patch?.durationMin ?? pl.minutes),
    );
    let startMin: number;
    let dur = wanted;
    if (patch?.startLocal != null) {
      // The user put this block HERE — exact placement, their call stands
      // even when the day is crowded (overlaps render side by side); it only
      // clips at midnight so the block can never wrap past the day.
      const [h, m] = patch.startLocal.split(":").map(Number);
      startMin = (h % 24) * 60 + m;
      if (startMin + dur > 1440) {
        dur = Math.max(5, 1440 - startMin);
        trimmed = true;
      }
      // Repositioning a session does not change WHOSE minutes it spends: a
      // `during` session the user dragged is still inside its commitment, so
      // it stays single-billed against the obligated ceiling. Without this the
      // note could fire purely because the user nudged a block by ten minutes.
      if (pl.inside) insideUids.add(pl.uid);
    } else if (pl.inside) {
      // Paired `during`: the commitment's own hours ARE the window. The
      // daytime band never applies — a 05:00 shift's work belongs at 05:00,
      // and an evening class's at night.
      const [cs, ce] = spanOf(pl.inside);
      const slot = firstFreeSlot(
        busyInside(pl.inside, [...blocks, ...placed]),
        cs,
        ce,
        Math.min(PROJECT_TUNING.sessionMinMin, wanted),
      );
      if (!slot) {
        dropped.push(pl.step.title);
        continue;
      }
      startMin = slot[0];
      if (slot[1] - slot[0] < wanted) trimmed = true;
      dur = Math.min(wanted, slot[1] - slot[0]);
      insideUids.add(pl.uid);
    } else {
      const need = Math.min(PROJECT_TUNING.sessionMinMin, wanted);
      const all = [...blocks, ...placed];
      // Inside the goal's own block first, when the project named one. The
      // host is not an obstacle to its own guest — the same rule `busyInside`
      // applies to a paired commitment — but everything else on the day still
      // is, so two sessions cannot stack on the same minutes.
      const host = pl.insideBlockUid
        ? all.find((b) => b.uid === pl.insideBlockUid)
        : undefined;
      // INTERSECTED with the band, never just the host's own span. A goal
      // block is a preference, not a place the person has said they will be —
      // unlike a `during` commitment, whose hours they genuinely are at, which
      // is why that path may legitimately leave the band ("a 05:00 shift's
      // work belongs at 05:00"). Hosting inside the host's raw span bought
      // minutes the band exists to protect: an art hour at 07:30 pulled
      // obligated work into the gentle start, and one at 23:00 placed it on
      // the declared sleep minute itself. A too-small intersection simply
      // yields no slot and falls through, so the preference contract holds.
      const [hostFrom, hostUntil] = host ? blockSpan(host) : [0, 0];
      const hosted = host
        ? firstFreeSlot(
            busyIntervalsOf(
              all.filter((b) => b.uid !== host.uid),
              unfold,
            ),
            Math.max(from, hostFrom),
            Math.min(until, hostUntil),
            need,
          )
        : null;
      // Otherwise the ordinary band, but charge the context-switch buffer so
      // work stops landing on the exact minute another block ends (Mark 2005;
      // docs/PROJECTS.md). Padding only the END of each busy interval is the
      // whole claim: it buys breathing room AFTER something, without also
      // reserving time before it and silently halving a tight day.
      //
      // Retried WITHOUT the buffer when nothing fits, because breathing room
      // is a preference and the session is the point. A day that can only fit
      // work by abutting is still a day the work should happen.
      const gap = PROJECT_TUNING.contextSwitchGapMin;
      const padded = firstFreeSlot(
        busyIntervalsOf(all, unfold).map(
          ([s, e]) => [s, e + gap] as [number, number],
        ),
        from,
        until,
        need,
      );
      const slot =
        hosted ??
        padded ??
        firstFreeSlot(busyIntervalsOf(all, unfold), from, until, need);
      if (!slot) {
        dropped.push(pl.step.title);
        continue;
      }
      startMin = slot[0];
      dur = Math.min(wanted, slot[1] - slot[0]);
      // A short session is only NEWS when the day failed to hold it. Landing
      // in the goal's own block is what the person asked for by linking, so a
      // 45-minute art hour capping a 60-minute session is their arrangement
      // working, not the plan falling short — and the shortfall note would
      // otherwise fire every single day, forever, blaming the day for a
      // preference they set. Manufactured pressure from a setting is exactly
      // what PRODUCT.md rules out, and a note that fires daily is one nobody
      // reads by the second week.
      if (slot[1] - slot[0] < wanted && !hosted) trimmed = true;
      // Only claim the host when the session actually landed in it.
      if (hosted && host?.uid) hostedUids.set(pl.uid, host.uid);
    }

    // Containment: a `during` session is semantically INSIDE its commitment,
    // and saying so is what lets the timeline render it as a child instead of
    // two events colliding side by side. Resolved after the slot is settled,
    // because the answer depends on where the session actually landed.
    const parentUid = pl.inside
      ? containerUidOf(
          pl.inside,
          [...blocks, ...placed],
          startMin,
          startMin + dur,
        )
      : // A goal-hosted session names its host directly: it was placed inside
        // that one block's span, so there is nothing to identify by time.
        hostedUids.get(pl.uid);

    const natures: NatureTag[] = pl.project.nature?.length
      ? pl.project.nature
      : ["obligation"];
    // Honesty chip: a still-blocked step's block wears "waits on X" whenever
    // that blockedness is CURRENT reality — a pinned day (the user's call)
    // and the real today (where the fill may schedule a dependent step right
    // after its dependency finishes in-plan). Future auto sessions carry no
    // chip: by their day, the plan has the dependencies done.
    const blockedBy =
      pl.blockedNow && (pl.pinned || date === refDate)
        ? pl.blockers.join(", ")
        : undefined;
    const recommendation = blockedBy
      ? pl.pinned
        ? `${pl.step.title} still waits on ${blockedBy}, and you set this time aside for it anyway. Your call stands.`
        : `${pl.step.title} waits on ${blockedBy}. The earlier block clears the way, and this slot holds its place.`
      : pl.inside
        ? `${pl.step.title} on ${pl.project.title}, inside ${pl.inside.label} where it belongs. This is time you're already there for, not an extra evening.`
        : pl.project.targetDate
          ? `A steady session on ${pl.project.title}. ${pl.step.title} is this day's piece, and blocks like this keep ${pl.project.targetDate} comfortable.`
          : `A steady session on ${pl.project.title}. ${pl.step.title} is this day's piece, and steady beats heroic every time.`;

    /**
     * A child never draws FINER than the thing it sits in.
     *
     * A leisure block is `window` precision on purpose: the timeline dissolves
     * its edges and swaps the clock for "evening, about 45m", because a start
     * time alone is enough to make leisure feel like work and measurably
     * reduce enjoyment of it (WELLBEING_EVIDENCE §4.2). Nesting a `slot`
     * session inside it puts a crisp, clocked box at the window's own start
     * minute — which hands the window back the exact number the whole
     * treatment exists to withhold, and does it to the person's art hour.
     *
     * Choosing to do project work inside a leisure block is the person's own
     * call and §0.0 says a capability they reached for needs no defence. How
     * it is DRAWN is not their call, it is ours, and that is precisely what
     * the vetoes constrain. So the session keeps its own register for every
     * other purpose and inherits only its container's precision.
     *
     * Deliberately keyed on the parent's precision rather than on "is this
     * goal-hosted": a `during` session inside a leisure-tagged commitment (a
     * standing volunteer shift, a band practice) has the identical shape and
     * would otherwise need the identical fix later.
     */
    const parentBlock = parentUid
      ? [...blocks, ...placed].find((b) => b.uid === parentUid)
      : undefined;
    // `precision ?? precisionForBlock(...)` — the RESOLVED value, which is the
    // read the field documents. Consulting only the derived register meant a
    // host somebody had explicitly marked as a window still handed its guest a
    // clock: the veto failing open in the exact direction it exists to close.
    const inheritedPrecision =
      parentBlock &&
      (parentBlock.precision ?? precisionForBlock(parentBlock)) === "window"
        ? ("window" as const)
        : undefined;

    placed.push({
      id: `${date}-${pl.uid}`,
      uid: pl.uid,
      ...(parentUid ? { parentUid } : {}),
      ...(inheritedPrecision ? { precision: inheritedPrecision } : {}),
      recurring: false,
      title: patch?.title ?? pl.step.title,
      start: isoAt(date, startMin),
      end: isoAt(date, startMin + dur),
      // The project's own register decides the budget, exactly as it does for
      // every other block (`kindForNatures`, docs/GOALS.md). Hardcoding "work"
      // here meant a passion project retagged `personal + leisure` still spent
      // obligated minutes and still counted against the obligated ceiling —
      // while `computeBalance`'s own `projectMin` comment already promised the
      // opposite ("a leisure-retagged passion project already lives in the
      // personal share"). Default stays `work`, because a project defaults to
      // `obligation`; what changes is that re-tagging one now means something.
      kind: patch?.kind ?? kindForNatures(natures, "work"),
      energy: patch?.energy ?? bandFor(energyAt(curve, startMin % 1440)),
      recommendation,
      activityType: patch?.activityType ?? "focus",
      interest: pl.project.title,
      energyRequirement: 0.7,
      expectedEnergyDelta: defaultDelta(patch?.activityType ?? "focus"),
      value: 0.8,
      natures: patch?.natures ?? natures,
      // The step's own appeal rides the block (a dread step gets its
      // activation scaffold, a loved one its landing room —
      // docs/ATTENTION_STYLE.md); a day-level relabel patch outranks it.
      ...(patch?.appeal
        ? { appeal: patch.appeal }
        : pl.step.appeal
          ? { appeal: pl.step.appeal }
          : {}),
      ...(patch?.outcome ? { outcome: patch.outcome } : {}),
      ...(blockedBy ? { blockedBy } : {}),
    });
  }

  // Honesty notes — information, never a gate: the reservation stands.
  if (dropped.length) {
    notes.push(
      `The day was too full to hold ${dropped.join(", ")}. Nothing is lost; the timeline reflows around what actually happens.`,
    );
  }
  if (trimmed) {
    notes.push(
      "The day couldn't hold every planned session at full size, so some project time got trimmed. Nothing is lost; the timeline recomputes around what actually happens.",
    );
  }
  /**
   * A session placed inside a container spends minutes that container's own
   * block ALREADY CONTRIBUTED — billing both would invent obligated hours the
   * user never works and fire the ceiling note on an ordinary day.
   *
   * The test is whether the HOST is itself counted, not whether a host exists.
   * A `during` commitment's block is `kind: "work"` and is in the sum, so
   * excluding its child prevents a double count. A goal's block is not: a
   * leisure hobby resolves to `kind: "personal"`, so excluding a session
   * hosted there counted those obligated minutes ZERO times — the day quietly
   * got an hour lighter, and the "this is more than usually feels
   * sustainable" note went silent on exactly the day someone stacked
   * obligated work into their art hour. That is a wellbeing signal failing
   * closed, which is the one direction it must never fail.
   */
  const allNow = [...blocks, ...placed];
  const doubleBilled = (uid?: string): boolean => {
    if (!uid) return false;
    if (insideUids.has(uid)) return true;
    const hostUid = hostedUids.get(uid);
    if (!hostUid) return false;
    return allNow.find((b) => b.uid === hostUid)?.kind === "work";
  };
  const obligated = allNow
    .filter((b) => b.kind === "work" && !doubleBilled(b.uid))
    .reduce((n, b) => n + durOf(b), 0);
  if (
    obligated > obligatedCeilingFor(profile) &&
    placed.some(
      (b) => b.natures?.includes("obligation") && !doubleBilled(b.uid),
    )
  ) {
    notes.push(
      `This day carries about ${Math.round(obligated / 6) / 10} hours of obligated work, past the point that usually feels sustainable. The plan holds; it's worth asking if one piece can breathe.`,
    );
  }
  const inFlight = candidates.filter((p) =>
    (stepsByProject[p.id] ?? []).some((s) => s.status !== "done"),
  ).length;
  if (inFlight > PROJECT_TUNING.projectsInFlightSoftCap) {
    notes.push(
      `${inFlight} projects are in flight right now. Fewer at once means each one gets real momentum, and finishes sooner if finishing is the goal.`,
    );
  }
  return { blocks: placed, notes, contention };
}

// ── Group division (deterministic MSPSP list scheduling — hosted layer) ─────

/** A member's position on their own capacity calendar: `day` is the offset
 *  from refDate, `used` the minutes already spent of that day's budget. */
interface MemberPoint {
  day: number;
  used: number;
}

const memberWorks = (
  m: ProjectMember,
  refDate: string,
  day: number,
  timeOff: ReadonlySet<string>,
): boolean => {
  const date = addDaysISO(refDate, day);
  if (timeOff.has(date)) return false;
  return (
    m.workingDays == null ||
    m.workingDays.length === 0 ||
    m.workingDays.includes(weekdayOf(date))
  );
};

/**
 * Divide a group project's remaining steps deterministically (MSPSP priority-
 * rule list scheduling — docs/PROJECTS.md): backward-pass priorities (min LF,
 * tie most-total-successors, then min LS, then id), min-completion-time
 * assignment among skill-qualified members (specialists preferred among near
 * ties, saving the generalists), proficiency-scaled durations, and manual
 * assignments always kept. Zero model calls; AI may only annotate the result.
 */
export function computeProjectAllocation(
  project: Project,
  steps: ProjectStep[],
  members: ProjectMember[],
  refDate: string,
): ProjectAllocation {
  const notes: string[] = [];
  const ordered = sortSteps(steps);
  const byId = new Map(steps.map((s) => [s.id, s]));
  const remaining = ordered.filter((s) => s.status !== "done");
  const perMember = members.map((m) => ({
    userId: m.user.id,
    assignedMin: 0,
    projectedFinish: undefined as string | undefined,
  }));
  if (!members.length || !remaining.length) {
    return { assignments: {}, perMember, notes };
  }

  // Feasibility gate: a missing skill is reported as a gap, never silently
  // scheduled around (Snauwaert & Vanhoucke 2023).
  const hasSkill = (m: ProjectMember, skill: string): boolean =>
    m.skills.some((s) => s.skill === skill);
  const covered = (skill: string): boolean =>
    members.some((m) => hasSkill(m, skill));
  const gaps = [
    ...new Set(
      remaining
        .filter((s) => s.requiredSkill && !covered(s.requiredSkill))
        .map((s) => s.requiredSkill!),
    ),
  ];
  if (gaps.length) {
    notes.push(
      `Nobody on the team covers ${gaps.join(", ")} yet, so those steps will wait. Adding the skill to someone's profile (or reshaping the step) unblocks them.`,
    );
  }
  const schedulable = remaining.filter(
    (s) => !s.requiredSkill || covered(s.requiredSkill),
  );

  // Backward CPM pass over the remaining DAG (te minutes; only relative
  // priority matters here) → LF, LS, transitive successor counts.
  const remainingIds = new Set(remaining.map((s) => s.id));
  const te = new Map(remaining.map((s) => [s.id, stepEffortMin(s)]));
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const s of remaining) {
    const start = s.dependsOn.reduce(
      (m, d) => (remainingIds.has(d) ? Math.max(m, ef.get(d) ?? 0) : m),
      0,
    );
    es.set(s.id, start);
    ef.set(s.id, start + (te.get(s.id) ?? 0));
  }
  const anchor = remaining.reduce((m, s) => Math.max(m, ef.get(s.id) ?? 0), 0);
  const succsOf = new Map<string, string[]>();
  for (const s of remaining) {
    for (const d of s.dependsOn) {
      if (!remainingIds.has(d)) continue;
      succsOf.set(d, [...(succsOf.get(d) ?? []), s.id]);
    }
  }
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (const s of [...remaining].reverse()) {
    const late = (succsOf.get(s.id) ?? []).reduce(
      (m, id) => Math.min(m, ls.get(id) ?? anchor),
      anchor,
    );
    lf.set(s.id, late);
    ls.set(s.id, late - (te.get(s.id) ?? 0));
  }
  const totalSuccs = new Map<string, number>();
  const countSuccs = (id: string, seen: Set<string>): void => {
    for (const succ of succsOf.get(id) ?? []) {
      if (seen.has(succ)) continue;
      seen.add(succ);
      countSuccs(succ, seen);
    }
  };
  for (const s of remaining) {
    const seen = new Set<string>();
    countSuccs(s.id, seen);
    totalSuccs.set(s.id, seen.size);
  }

  // Priority order: min LF, tie most-total-successors, then min LS, then id
  // (LFT is the best-performing classic rule — Kolisch & Hartmann 1999).
  const priorityCmp = (a: ProjectStep, b: ProjectStep): number => {
    const dlf = (lf.get(a.id) ?? 0) - (lf.get(b.id) ?? 0);
    if (dlf !== 0) return dlf;
    const dsucc = (totalSuccs.get(b.id) ?? 0) - (totalSuccs.get(a.id) ?? 0);
    if (dsucc !== 0) return dsucc;
    const dls = (ls.get(a.id) ?? 0) - (ls.get(b.id) ?? 0);
    if (dls !== 0) return dls;
    // Deadline math exhausted: the user's own drag order is the human's say
    // on what comes first (dragging a bar earlier re-ranks it).
    if (a.order !== b.order) return a.order - b.order;
    return a.id < b.id ? -1 : 1;
  };

  const byUserId = new Map(members.map((m) => [m.user.id, m]));
  const timeOffOf = new Map(
    members.map((m) => [m.user.id, new Set(m.timeOff)] as const),
  );
  const memberFree = new Map<string, MemberPoint>(
    members.map((m) => [m.user.id, { day: 0, used: 0 }]),
  );
  const load = new Map<string, number>(members.map((m) => [m.user.id, 0]));
  const lastFinish = new Map<string, number>();

  const ALLOC_MAX_DAYS = 20_000;
  const advance = (m: ProjectMember, p: MemberPoint): MemberPoint | null => {
    const off = timeOffOf.get(m.user.id)!;
    let { day, used } = p;
    let guard = 0;
    while (
      (!memberWorks(m, refDate, day, off) || used >= m.dailyCapacityMin) &&
      guard++ < ALLOC_MAX_DAYS
    ) {
      day++;
      used = 0;
    }
    return guard >= ALLOC_MAX_DAYS ? null : { day, used };
  };
  const walk = (
    m: ProjectMember,
    start: MemberPoint,
    minutes: number,
    record?: (day: number, take: number) => void,
    pins?: Record<string, number>,
    step?: ProjectStep,
  ): MemberPoint | null => {
    let point = advance(m, start);
    let left = minutes;
    while (point && left > 0) {
      const date = addDaysISO(refDate, point.day);
      if (step && onBreak(step, date)) {
        // A declared break is absolute — zero minutes; hop to the next day.
        point = advance(m, { day: point.day + 1, used: 0 });
        continue;
      }
      const pin = pins?.[date];
      if (pin === 0) {
        // An explicit rest day for this step: hop to the next day.
        point = advance(m, { day: point.day + 1, used: 0 });
        continue;
      }
      const cap = m.dailyCapacityMin - point.used;
      const take = Math.min(pin != null ? Math.min(pin, cap) : cap, left);
      if (take > 0) record?.(point.day, take);
      point = { day: point.day, used: point.used + take };
      left -= take;
      if (left > 0) point = advance(m, { day: point.day + 1, used: 0 });
    }
    return point;
  };
  const pointTime = (m: ProjectMember, p: MemberPoint): number =>
    p.day + p.used / m.dailyCapacityMin;
  const startPoint = (m: ProjectMember, release: number): MemberPoint => {
    const free = memberFree.get(m.user.id)!;
    if (pointTime(m, free) >= release) return free;
    const day = Math.floor(release);
    return {
      day,
      used: Math.min(
        m.dailyCapacityMin,
        Math.ceil((release - day) * m.dailyCapacityMin),
      ),
    };
  };
  const durationFor = (m: ProjectMember, s: ProjectStep): number => {
    const level = s.requiredSkill
      ? (m.skills.find((k) => k.skill === s.requiredSkill)?.level ?? 3)
      : 3;
    const speed = PROJECT_TUNING.skillSpeed[level] ?? 1;
    return Math.max(1, Math.round((te.get(s.id) ?? 0) / speed));
  };

  const doneAt = new Map<string, number>(); // stepId → completion time (float days)
  const assignments: Record<string, string> = {};
  const windows: NonNullable<ProjectAllocation["windows"]> = {};
  const pending = [...schedulable];
  let projectedFinishDay: number | null = null;

  while (pending.length) {
    const eligible = pending.filter((s) =>
      s.dependsOn.every((d) => {
        const dep = byId.get(d);
        return dep == null || dep.status === "done" || doneAt.has(d);
      }),
    );
    if (!eligible.length) break; // waits on a gapped/looped step — already noted
    eligible.sort(priorityCmp);
    const s = eligible[0];
    pending.splice(pending.indexOf(s), 1);

    const release = Math.max(
      s.dependsOn.reduce((m, d) => Math.max(m, doneAt.get(d) ?? 0), 0),
      // Start-no-earlier-than: a dragged bar waits for its date.
      s.notBefore ? Math.max(0, daysBetweenISO(refDate, s.notBefore)) : 0,
    );
    const qualified = s.requiredSkill
      ? members.filter((m) => hasSkill(m, s.requiredSkill!))
      : members;

    // Consent gate: only an ACCEPTED assignment is someone's work; a proposed
    // hand-off keeps the step in the shared pool until the delegate says yes.
    const assignee = effectiveAssignee(s);
    let chosen: ProjectMember | null = null;
    if (assignee && byUserId.has(assignee)) {
      chosen = byUserId.get(assignee)!; // an accepted assignment always wins
    } else if (assignee) {
      // Assigned to someone off the roster — theirs to keep; not simulatable.
      doneAt.set(s.id, release);
      continue;
    } else {
      // Min-completion-time among the qualified; among near ties (±1 day)
      // the narrowest skill set wins — save the generalists.
      const options = qualified
        .map((m) => {
          const end = walk(
            m,
            startPoint(m, release),
            durationFor(m, s),
            undefined,
            undefined,
            s,
          );
          return end ? { m, endTime: pointTime(m, end) } : null;
        })
        .filter((o): o is { m: ProjectMember; endTime: number } => o != null)
        .sort((a, b) =>
          a.endTime !== b.endTime
            ? a.endTime - b.endTime
            : a.m.user.id < b.m.user.id
              ? -1
              : 1,
        );
      if (!options.length) continue;
      const best = options[0].endTime;
      chosen = options
        .filter((o) => o.endTime <= best + 1)
        .sort((a, b) => {
          if (a.m.skills.length !== b.m.skills.length) {
            return a.m.skills.length - b.m.skills.length;
          }
          if (a.endTime !== b.endTime) return a.endTime - b.endTime;
          return a.m.user.id < b.m.user.id ? -1 : 1;
        })[0].m;
    }

    const duration = durationFor(chosen, s);
    // Record the real per-day takes so the timeline can show member-PARALLEL
    // windows: two independent steps with different people overlap honestly.
    const takes: { day: number; minutes: number }[] = [];
    const end = walk(
      chosen,
      startPoint(chosen, release),
      duration,
      (day, take) => takes.push({ day, minutes: take }),
      s.dayBudgets,
      s,
    );
    if (!end) continue;
    if (takes.length) {
      windows[s.id] = {
        plannedStart: addDaysISO(refDate, takes[0].day),
        plannedFinish: addDaysISO(refDate, takes[takes.length - 1].day),
        sessions: takes.map((t) => ({
          date: addDaysISO(refDate, t.day),
          minutes: t.minutes,
        })),
      };
    }
    const endTime = pointTime(chosen, end);
    memberFree.set(chosen.user.id, end);
    doneAt.set(s.id, endTime);
    load.set(chosen.user.id, (load.get(chosen.user.id) ?? 0) + duration);
    lastFinish.set(
      chosen.user.id,
      Math.max(lastFinish.get(chosen.user.id) ?? 0, end.day),
    );
    projectedFinishDay = Math.max(projectedFinishDay ?? 0, end.day);
    if (!assignee) assignments[s.id] = chosen.user.id;
  }

  return {
    assignments,
    ...(Object.keys(windows).length ? { windows } : {}),
    perMember: members.map((m) => ({
      userId: m.user.id,
      assignedMin: load.get(m.user.id) ?? 0,
      ...(lastFinish.has(m.user.id)
        ? { projectedFinish: addDaysISO(refDate, lastFinish.get(m.user.id)!) }
        : {}),
    })),
    ...(projectedFinishDay != null
      ? { projectedFinish: addDaysISO(refDate, projectedFinishDay) }
      : {}),
    notes,
  };
}

// ── Prompt context (mirrors pursuit-context.ts — derived numbers only) ──────

/** The compact, prompt-ready view of one project — what the AI layer sees.
 *  Derived numbers only, stable for a given day. */
export interface ProjectContextEntry {
  id: string;
  title: string;
  targetDate?: string;
  health: ProjectHealth;
  remainingMin: number;
  nextStepTitle?: string;
  stepsDone: number;
  stepsTotal: number;
}

/** Compact AI/prompt view of the active projects — nearest deadline first,
 *  capped at 8 (the same restraint as pursuitContextFor). */
export function projectContextFor(
  projects: Project[],
  stepsByProject: Record<string, ProjectStep[]>,
  date: string,
  commitments?: Commitment[],
  /** The person — health read against what their week actually holds, the
   *  same forecast the day plan reads. Omit and the default daily budget is
   *  used, as before. */
  profile?: OnboardingProfile,
): ProjectContextEntry[] {
  const ctx = resolvedCtx({
    refDate: date,
    ...(commitments ? { commitments } : {}),
    ...(profile ? { profile } : {}),
  });
  return projects
    .filter((p) => p.status === "active")
    .map((p): ProjectContextEntry => {
      const steps = stepsByProject[p.id] ?? [];
      const byId = new Map(steps.map((s) => [s.id, s]));
      const next = sortSteps(steps).find(
        (s) => s.status !== "done" && !stepBlocked(s, byId),
      );
      return {
        id: p.id,
        title: p.title,
        ...(p.targetDate ? { targetDate: p.targetDate } : {}),
        health: projectHealthFor(p, steps, ctx),
        remainingMin: projectRemainingMin(steps),
        ...(next ? { nextStepTitle: next.title } : {}),
        stepsDone: steps.filter((s) => s.status === "done").length,
        stepsTotal: steps.length,
      };
    })
    .sort((a, b) => {
      const ta = a.targetDate ?? "9999-12-31";
      const tb = b.targetDate ?? "9999-12-31";
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    })
    .slice(0, 8);
}
