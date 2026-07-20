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
import { HOSTS_ITS_OWN_WORK, PROJECT_TUNING } from "./catalog.js";
import { defaultDelta } from "./activities.js";
import { energyAt, awakeWindow, parseClock } from "./energy-model.js";
import { obligatedCeilingFor } from "./pursuits.js";
import {
  addDaysISO,
  bandFor,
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
  // Work placed INSIDE a commitment cannot exceed the commitment: a one-hour
  // class holds at most an hour of the coursework it generates, whatever the
  // default budget says. `around` work draws on free time, which the
  // commitment's length says nothing about.
  if (pair?.timing !== "during") return own;
  return Math.min(own, commitmentSpanMin(pair.commitment));
};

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
  const neverWorks = days != null && days.size === 0;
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
  ctx: ProjectCapacityCtx,
  opts: { optimistic?: boolean } = {},
): ProjectSchedule {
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
  return scheduleCore(project, steps, ctx, opts.optimistic).health;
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
): DayCandidate[] {
  const refMs = dayReferenceMs(date);
  const candidates: DayCandidate[] = [];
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

    const ctx: ProjectCapacityCtx = { refDate: date, commitments };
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

    const remainingDays = fill.totalRemainingMin / budgetFor(p, ctx);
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
): { blocks: PlanBlock[]; notes: string[] } {
  const placed: PlanBlock[] = [];
  const notes: string[] = [];
  const refDate = opts.refDate ?? date;
  if (!projects.length) return { blocks: placed, notes };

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
    return { blocks: placed, notes };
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
  const capacityCtx: ProjectCapacityCtx = {
    refDate,
    commitments: profile.commitments,
  };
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
    // A `during` project's sessions belong to the commitment's own hours; on a
    // date the commitment does not run, that span does not exist, so its work
    // has nowhere to be (the fill already agrees — the day isn't a working one).
    const inside =
      pair?.timing === "during" &&
      (pair.commitment.days ?? []).includes(weekdayOf(date))
        ? pair.commitment
        : undefined;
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
      });
    }
  }
  if (!placements.length) return { blocks: placed, notes };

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

  /** The commitment's own span on this date, in the waking frame. */
  const spanOf = (c: Commitment): [number, number] => {
    const s = unfold(parseClock(c.start ?? "09:00"));
    return [s, s + commitmentSpanMin(c)];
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
    const label = (c.label ?? "").trim().toLowerCase();
    return busyIntervalsOf(
      all.filter((b) => {
        if (!b.uid?.startsWith("commit-")) return true;
        const bs = unfold(minutesOfISO(b.start));
        const be = Math.max(bs + 5, unfold(minutesOfISO(b.end)));
        // Two kinds of commitment block are NOT obstacles to this session:
        //
        //  1. The paired commitment itself. Matched by containment PLUS its
        //     label, never containment alone: schedule.ts splits a commitment
        //     around lunch into segments that both carry `cap(c.label)`, so
        //     the label is what tells a segment of the container apart from a
        //     DIFFERENT commitment that merely nests inside it (a 10:00 standup
        //     inside the 09:00-17:00 workday is real, occupied time and must
        //     stay busy). Matching on the uid's slug + list index would tie
        //     this module to a naming scheme schedule.ts never promised.
        //  2. A commitment that CONTAINS the paired span. Pair to that standup
        //     and the surrounding workday is not in the way: you are at both
        //     at once. Without this, the enclosing block saturates the span and
        //     the session is dropped every single day.
        const isContainer = bs <= cs && be >= ce;
        const isOwnSegment =
          bs >= cs &&
          be <= ce &&
          (b.title ?? "").trim().toLowerCase() === label;
        return !(isContainer || isOwnSegment);
      }),
      unfold,
    );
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
      const slot = firstFreeSlot(
        busyIntervalsOf([...blocks, ...placed], unfold),
        from,
        until,
        Math.min(PROJECT_TUNING.sessionMinMin, wanted),
      );
      if (!slot) {
        dropped.push(pl.step.title);
        continue;
      }
      startMin = slot[0];
      if (slot[1] - slot[0] < wanted) trimmed = true;
      dur = Math.min(wanted, slot[1] - slot[0]);
    }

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

    placed.push({
      id: `${date}-${pl.uid}`,
      uid: pl.uid,
      recurring: false,
      title: patch?.title ?? pl.step.title,
      start: isoAt(date, startMin),
      end: isoAt(date, startMin + dur),
      kind: patch?.kind ?? "work",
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
  // A session placed INSIDE a commitment spends minutes the commitment's own
  // block already contributed — billing both would invent obligated hours the
  // user never works and fire the ceiling note on a perfectly ordinary day.
  const obligated = [...blocks, ...placed]
    .filter((b) => b.kind === "work" && !(b.uid && insideUids.has(b.uid)))
    .reduce((n, b) => n + durOf(b), 0);
  if (
    obligated > obligatedCeilingFor(profile) &&
    placed.some(
      (b) =>
        b.natures?.includes("obligation") && !(b.uid && insideUids.has(b.uid)),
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
  return { blocks: placed, notes };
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
): ProjectContextEntry[] {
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
        health: projectHealthFor(p, steps, { refDate: date, commitments }),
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
