/**
 * "Round out your day" — the keyless fulfillment recommender (docs/GOALS.md).
 *
 * A day is not only what you planned. This fuses the signals the engine already
 * has into a short, ranked list of ways to make TODAY fuller — with NO AI key.
 * Two row kinds:
 *   • keep  — sessions the scheduler ALREADY placed (a pursuit push, a fresh
 *             release, a recovery nap). We surface them in fulfillment language;
 *             we never re-place them (the engine already did).
 *   • reach — the NEXT unmet needs the single-slot placers structurally couldn't
 *             fit: thin you-time / connection (actionable quota deficits) and the
 *             rhythms that have gone quiet. Tapping one lands an editable,
 *             reversible block — Pendi proposes, the person disposes.
 *
 * Asymmetry is load-bearing (QuotaReport, docs/GOALS.md): only `under` you-time
 * and social are deficits to relieve; leisure / movement are a LENS, never an
 * alarm, so they are never surfaced here as something you're failing to do.
 * Restraint over nagging: keep it short, let the UI snooze with a decaying
 * cooldown (passed back as `suppressed`), and go quiet on a full, rounded day.
 *
 * Pure + deterministic + keyless. The API's AI layer may re-order or warm the
 * copy on top — it is never the only door.
 */
import type {
  ActivityType,
  GeneratedDayPlan,
  NatureTag,
  OnboardingProfile,
  Project,
  ProjectStep,
  QuotaReport,
  Reminder,
  Rhythm,
  RhythmCategory,
  TimeKind,
  Todo,
  WeatherSummary,
} from "@pendi/types";
import { FULFILLMENT_TUNING } from "./catalog.js";
import { projectHealthFor } from "./projects.js";
import { quotaReportFor } from "./pursuits.js";
import { rankRhythms } from "./rhythms.js";
import { dayReferenceMs, todoDeadlineMs, urgencyScore } from "./urgency.js";

/** Priority of an unmet quota: a base for the signal plus the size of the
 *  shortfall, so the budget furthest under its target leads (value-per-need). */
const deficitValue = (base: number, targetMin: number, plannedMin: number) =>
  base + FULFILLMENT_TUNING.reachDeficitWeight * (targetMin - plannedMin);

export type FulfillmentSignal =
  | "pursuit"
  | "project"
  | "release"
  | "nap"
  | "youTime"
  | "social"
  | "rhythm"
  | "todo"
  | "reminder";

export interface FulfillmentRow {
  /** Stable key for per-row snooze / decaying cooldown (UI-owned state). */
  id: string;
  /** `keep` surfaces an already-placed block; `reach` proposes a new one. */
  kind: "keep" | "reach";
  signal: FulfillmentSignal;
  /** Warm, concrete one-liner — an observation/invitation, never a verdict. */
  reason: string;
  /** keep rows: the already-placed block to keep or dismiss. */
  blockUid?: string;
  /** reach rhythm rows: the rhythm this came from (for logging/dedup). */
  rhythmLabel?: string;
  /** reach rows: seeds the manual event editor with a real when/where. */
  prefill?: {
    title: string;
    kind: TimeKind;
    activityType: ActivityType;
    /** The seeding entity's declared register, carried so the placed block
     *  keeps it. A prefill without natures produces a block `precisionForBlock`
     *  reads as unstated, which is how a leisure pursuit ends up wearing a
     *  clock time (docs/WELLBEING_EVIDENCE.md §4.2). */
    natures?: NatureTag[];
  };
  /** Higher = surfaced first; keep rows outrank reach rows. */
  score: number;
}

export interface FulfillmentInput {
  plan: GeneratedDayPlan;
  profile: OnboardingProfile;
  /** ISO date of the viewed day (YYYY-MM-DD). */
  date: string;
  /** Optional — when the UI has loaded them, adds "rhythm" reach rows. */
  rhythms?: Rhythm[];
  /** Open to-dos — surfaced as "todo" reach rows, scored by priority × deadline
   *  ({@link urgencyScore}), ranked ABOVE leisure/rhythm rows. */
  todos?: Todo[];
  /** Pending reminders — surfaced as "reminder" reach rows (those mirroring a
   *  to-do via entityRef are skipped to avoid duplicates). */
  reminders?: Reminder[];
  /** Projects (docs/PROJECTS.md) — an at-risk/behind one earns a "project"
   *  reach row, suppressed when the day already keeps its placed session. */
  projects?: Project[];
  /** Steps per project id — the health read needs the DAG. */
  projectSteps?: Record<string, ProjectStep[]>;
  /** Row ids the user dismissed/snoozed this cycle (cooldown lives in the UI). */
  suppressed?: ReadonlyArray<string>;
  weather?: WeatherSummary;
  /** Max REACH rows (keep rows are always surfaced). Default 3. */
  maxReach?: number;
}

/** A warm "<title>, due …" one-liner for a to-do / reminder reach row. */
/** A short, locale-friendly day label ("Jul 5") from a `YYYY-MM-DD` string.
 *  composeFulfillment runs client-side, so this renders in the viewer's own
 *  locale — never surface a raw ISO date in user-facing copy. */
function fmtDay(day: string): string {
  const ms = Date.parse(`${day}T00:00:00`);
  if (Number.isNaN(ms)) return day;
  return new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function dueReason(
  title: string,
  deadline: string | undefined,
  date: string,
): string {
  if (!deadline) return `${title}.`;
  const day = deadline.slice(0, 10);
  if (day < date) return `${title} is overdue.`;
  if (day === date) return `${title} is due today.`;
  const days = Math.round(
    (Date.parse(`${day}T00:00:00`) - Date.parse(`${date}T00:00:00`)) /
      86_400_000,
  );
  if (days === 1) return `${title} is due tomorrow.`;
  if (days <= 7) return `${title}, due in ${days} days.`;
  return `${title}, due ${fmtDay(day)}.`;
}

/** RhythmCategory → a sensible event prefill (mirrors rhythm-nudge.svelte). */
const PREFILL: Record<
  RhythmCategory,
  { kind: TimeKind; activityType: ActivityType }
> = {
  chore: { kind: "personal", activityType: "other" },
  hobby: { kind: "personal", activityType: "leisure" },
  play: { kind: "personal", activityType: "leisure" },
  movement: { kind: "movement", activityType: "movement" },
  outdoor: { kind: "movement", activityType: "movement" },
  social: { kind: "connection", activityType: "leisure" },
  selfcare: { kind: "rest", activityType: "rest" },
  other: { kind: "personal", activityType: "leisure" },
};

/** A scheduler-placed suggestion block → a "keep" row, else null. */
function keepRow(uid: string, title: string): FulfillmentRow | null {
  if (uid.startsWith("pursuit-push-")) {
    return {
      id: uid,
      kind: "keep",
      signal: "pursuit",
      reason: `Pendi found a slot for ${title} — keep it on today?`,
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepPursuitPush,
    };
  }
  if (uid.startsWith("project-")) {
    return {
      id: uid,
      kind: "keep",
      signal: "project",
      reason: `${title} is booked today, one steady step on a bigger thing.`,
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepProject,
    };
  }
  if (uid.startsWith("release-")) {
    return {
      id: uid,
      kind: "keep",
      signal: "release",
      reason: `${title} just dropped — there's a slot for it today.`,
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepRelease,
    };
  }
  if (uid === "nap") {
    return {
      id: uid,
      kind: "keep",
      signal: "nap",
      reason: "A short recovery nap fits your dip today.",
      blockUid: uid,
      score: FULFILLMENT_TUNING.keepNap,
    };
  }
  return null;
}

/**
 * Compose the day's "round it out" rows. Keyless and deterministic: with no
 * rhythms and no quotas set it still surfaces what the scheduler placed and any
 * default you-time/social deficit. Returns keep rows first, then the top reach
 * rows by largest actionable need.
 */
export function composeFulfillment(input: FulfillmentInput): FulfillmentRow[] {
  const { plan, profile, date, rhythms, todos, reminders, weather } = input;
  const maxReach = input.maxReach ?? 3;
  const suppressed = new Set(input.suppressed ?? []);
  const blocks = plan.blocks ?? [];

  // ── keep: surface what the scheduler already placed (never re-place) ───────
  const keep: FulfillmentRow[] = [];
  for (const b of blocks) {
    const row = keepRow(b.uid, b.title);
    if (row && !suppressed.has(row.id)) keep.push(row);
  }

  // ── reach: the next unmet needs the single-slot placers couldn't fit ───────
  const reach: FulfillmentRow[] = [];

  // Quota deficits — ONLY `under` you-time / social are actionable. Leisure and
  // movement are a lens (none|thin|ok|high), never surfaced here as a deficit.
  const quota: QuotaReport | undefined =
    plan.quota ??
    (plan.balance ? quotaReportFor(profile, plan.balance, blocks) : undefined);
  if (quota) {
    if (quota.youTime.state === "under") {
      // Recharge dial (docs/ATTENTION_STYLE.md §3): an `engaged` profile's
      // you-time reach suggests something alive — making or practicing —
      // instead of only quiet rest.
      const engaged = profile.focusStyle?.recharge === "engaged";
      reach.push({
        id: "reach-youtime",
        kind: "reach",
        signal: "youTime",
        reason: engaged
          ? "Your own time is thin today, so claim a little back to make or practice something of yours?"
          : "Your own time is thin today — carve a little back?",
        prefill: {
          title: engaged ? "Something of your own" : "Time for yourself",
          kind: "personal",
          activityType: "leisure",
        },
        score: deficitValue(
          FULFILLMENT_TUNING.reachYouTimeBase,
          quota.youTime.targetMin,
          quota.youTime.plannedMin,
        ),
      });
    }
    // Social `under` — but never when the user set social to 0 by choice.
    const socialZeroByChoice = profile.quotas?.socialMin === 0;
    if (quota.social.state === "under" && !socialZeroByChoice) {
      reach.push({
        id: "reach-social",
        kind: "reach",
        signal: "social",
        reason: "No connection time yet — reach out to someone today?",
        prefill: {
          title: "Reach out to someone",
          kind: "connection",
          activityType: "leisure",
        },
        score: deficitValue(
          FULFILLMENT_TUNING.reachSocialBase,
          quota.social.targetMin,
          quota.social.plannedMin,
        ),
      });
    }
  }

  // To-dos + reminders — the deadline-driven work the day should make room for.
  // Scored by priority × deadline proximity (urgencyScore), based at reachTodoBase
  // so they ALWAYS outrank quiet rhythms (leisure), and an urgent one climbs past
  // the quota deficits too. The reach cap + sort then surface the most pressing.
  const refMs = dayReferenceMs(date);
  const todoRow = (
    idPrefix: string,
    signal: "todo" | "reminder",
    title: string,
    deadline: string | undefined,
    deadlineMs: number | null,
    priority: number | undefined,
    id: string,
  ): FulfillmentRow => ({
    id: `${idPrefix}-${id}`,
    kind: "reach",
    signal,
    reason: dueReason(title, deadline, date),
    prefill: { title, kind: "personal", activityType: "other" },
    score:
      FULFILLMENT_TUNING.reachTodoBase +
      FULFILLMENT_TUNING.reachTodoWeight *
        urgencyScore({ priority, deadlineMs, referenceMs: refMs }),
  });
  // A `notBefore` gate hides an item from recommendations until that day arrives
  // (e.g. an exam registration that opens later) — the moment it does, its priority
  // takes over. Day-granular against the viewed date (ISO prefixes sort = sort).
  const gated = (notBefore?: string) =>
    !!notBefore && notBefore.slice(0, 10) > date;
  for (const t of todos ?? []) {
    if (t.status !== "open") continue;
    if (gated(t.notBefore)) continue;
    reach.push(
      todoRow(
        "reach-todo",
        "todo",
        t.title,
        t.deadline,
        todoDeadlineMs(t.deadline),
        t.priority,
        t.id,
      ),
    );
  }
  for (const r of reminders ?? []) {
    if (r.status !== "pending") continue;
    if (r.entityRef?.kind === "todo") continue; // mirrors a to-do; avoid a dupe row
    if (gated(r.notBefore)) continue;
    const ms = Date.parse(r.dueAt);
    reach.push(
      todoRow(
        "reach-reminder",
        "reminder",
        r.message,
        r.dueAt.slice(0, 10),
        Number.isNaN(ms) ? null : ms,
        r.priority,
        r.id,
      ),
    );
  }

  // Projects leaning on their buffer — deadline work the day should make room
  // for, scored like to-dos (base above quiet rhythms + urgency by date). A
  // day already keeping the project's placed session is left alone.
  for (const p of input.projects ?? []) {
    if (p.status !== "active" || !p.targetDate) continue;
    if (keep.some((k) => k.blockUid?.startsWith(`project-${p.id}-`))) continue;
    const health = projectHealthFor(p, (input.projectSteps ?? {})[p.id] ?? [], {
      refDate: date,
      commitments: profile.commitments,
    });
    if (health !== "at-risk" && health !== "behind") continue;
    const targetDay = p.targetDate.slice(0, 10);
    const reason =
      targetDay < date
        ? `${p.title} is past its ${fmtDay(targetDay)} target, but a session today still moves it forward.`
        : targetDay === date
          ? `${p.title} is due today, so a session now keeps it on track.`
          : `${p.title} could use a session today, so ${fmtDay(targetDay)} feels easier.`;
    reach.push({
      id: `reach-project-${p.id}`,
      kind: "reach",
      signal: "project",
      reason,
      prefill: {
        title: `A session on ${p.title}`,
        kind: "work",
        activityType: "focus",
        // Carry the project's own register. Without it the placed block has no
        // natures, so `precisionForBlock` reads it as unstated and whatever
        // resolves the absent case gives it a clock — which means one tap on a
        // leisure-register project stamps a start time on it, the exact harm
        // §4.2 measures (docs/WELLBEING_EVIDENCE.md). The register is the
        // person's declaration and it has to survive the round trip.
        natures: p.nature,
      },
      score:
        FULFILLMENT_TUNING.reachProjectBase +
        FULFILLMENT_TUNING.reachProjectWeight *
          urgencyScore({
            deadlineMs: todoDeadlineMs(p.targetDate),
            referenceMs: refMs,
          }),
    });
  }

  // Rhythms that have gone quiet — no auto-placer exists for these, so they are
  // exactly the gaps the single-slot placers can't reach.
  if (rhythms?.length) {
    const ranked = rankRhythms(rhythms, date, { weather, limit: maxReach + 2 });
    let i = 0;
    for (const s of ranked) {
      const pf = PREFILL[s.category];
      reach.push({
        id: `reach-rhythm-${s.rhythmId ?? s.label.toLowerCase()}`,
        kind: "reach",
        signal: "rhythm",
        reason: s.reason || `${s.label} has gone quiet — a session today?`,
        rhythmLabel: s.label,
        prefill: {
          title: s.label,
          kind: pf.kind,
          activityType: pf.activityType,
        },
        score: FULFILLMENT_TUNING.reachRhythmBase - i++,
      });
    }
  }

  const rankedReach = reach
    .filter((r) => !suppressed.has(r.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxReach);

  return [...keep.sort((a, b) => b.score - a.score), ...rankedReach];
}
