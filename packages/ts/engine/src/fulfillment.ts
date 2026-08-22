/**
 * "Round out your day" — the fulfillment recommender (docs/GOALS.md).
 *
 * Pure, deterministic and **keyless**: the API's AI layer may re-order or warm
 * the copy on top, but it is never the only door.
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
  /** `keep` surfaces a block the scheduler ALREADY placed and never re-places
   *  it; `reach` proposes a new, editable, reversible one. */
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
    /** The seeding entity's declared register. **Absent means unstated to
     *  `precisionForBlock`**, which is how a leisure pursuit ends up wearing a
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
  /** Steps per project id — keyed, because the health read needs the DAG. */
  projectSteps?: Record<string, ProjectStep[]>;
  /** Row ids the user dismissed/snoozed this cycle (cooldown lives in the UI). */
  suppressed?: ReadonlyArray<string>;
  weather?: WeatherSummary;
  /** Max REACH rows (keep rows are always surfaced). Default 3. */
  maxReach?: number;
}

/** A short day label ("Jul 5") from a `YYYY-MM-DD` string. composeFulfillment
 *  runs client-side, so this renders in the VIEWER's locale — never surface a
 *  raw ISO date in user-facing copy. */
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
 * Compose the day's "round it out" rows: **keep rows first**, then the top
 * `maxReach` reach rows by score. With no rhythms and no quotas set it still
 * surfaces what the scheduler placed and any default you-time/social deficit.
 */
export function composeFulfillment(input: FulfillmentInput): FulfillmentRow[] {
  const { plan, profile, date, rhythms, todos, reminders, weather } = input;
  const maxReach = input.maxReach ?? 3;
  const suppressed = new Set(input.suppressed ?? []);
  const blocks = plan.blocks ?? [];

  const keep: FulfillmentRow[] = [];
  for (const b of blocks) {
    const row = keepRow(b.uid, b.title);
    if (row && !suppressed.has(row.id)) keep.push(row);
  }

  const reach: FulfillmentRow[] = [];

  // ONLY `under` you-time / social are actionable. Leisure and movement are a
  // LENS, never surfaced here as something the person is failing to do.
  const quota: QuotaReport | undefined =
    plan.quota ??
    (plan.balance ? quotaReportFor(profile, plan.balance, blocks) : undefined);
  if (quota) {
    if (quota.youTime.state === "under") {
      // Recharge dial (docs/ATTENTION_STYLE.md §3).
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

  // Based at reachTodoBase so a deadline row ALWAYS outranks a quiet rhythm, and
  // an urgent one climbs past the quota deficits too.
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
  // Day-granular against the VIEWED date, not the wall clock; ISO prefixes are
  // ordered by string comparison, so no parse is needed.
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

  // Projects leaning on their buffer. A day already keeping the project's
  // placed session is left alone.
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
        // The register is the person's declaration and has to survive the round
        // trip — drop it and one tap stamps a clock on a leisure project.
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
