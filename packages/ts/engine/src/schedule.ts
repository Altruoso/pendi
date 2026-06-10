/**
 * Recurring schedules + per-day expansion — the iCalendar master/override model
 * (docs/SCHEDULING.md). A user has a standing **schedule** of recurring blocks
 * (each with an RRULE saying which days it recurs); a given day is *computed* by
 * resolving the effective schedule version, expanding the blocks that occur on
 * that date, and applying that day's overrides. Pure; no I/O, no calendar deps.
 */
import type {
  OnboardingProfile,
  WeatherSummary,
  GeneratedDayPlan,
  PlanBlock,
  RecurringBlock,
  ScheduleVersion,
  DayOverride,
  Weekday,
  Goal,
  EnergyLevel,
  EnergyPoint,
} from "@pendi/types";
import {
  parseClock,
  baselineEnergy,
  applyActivityEffects,
  weatherMultiplier,
  energyAt,
  SAMPLE_STEP,
} from "./energy-model.js";
import { requirementFor, defaultDelta } from "./activities.js";
import { buildIntro } from "./recommender.js";

const ORDER: Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
// new Date().getUTCDay(): 0=Sun … 6=Sat
const BY_UTC_DAY: Weekday[] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Weekday (MO…SU) of an ISO date, computed in UTC so it's deterministic. */
export function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split("-").map(Number);
  return BY_UTC_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** Does a (simple) RRULE occur on `date`? Handles FREQ=DAILY and FREQ=WEEKLY;BYDAY. */
export function occursOn(rrule: string, date: string): boolean {
  const parts: Record<string, string> = {};
  for (const kv of rrule.split(";")) {
    const [k, v] = kv.split("=");
    if (k) parts[k.toUpperCase()] = v ?? "";
  }
  if (parts.FREQ === "WEEKLY") {
    const byday = (parts.BYDAY ?? "").split(",").filter(Boolean);
    return byday.length === 0 || byday.includes(weekdayOf(date));
  }
  return true; // DAILY or unknown → treat as every day
}

/** Spread `cadence` occurrences evenly across the week (no weekend assumptions). */
export function spreadDays(cadence: number): Weekday[] {
  const n = Math.max(1, Math.min(7, Math.round(cadence)));
  if (n >= 7) return [...ORDER];
  const out = new Set<Weekday>();
  for (let i = 0; i < n; i++) out.add(ORDER[Math.round((i * 7) / n) % 7]);
  return [...out];
}

const rruleFor = (days: Weekday[]): string =>
  days.length >= 7 || days.length === 0
    ? "FREQ=DAILY"
    : `FREQ=WEEKLY;BYDAY=${days.join(",")}`;

const clock = (min: number): string => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const isoAt = (date: string, min: number): string =>
  `${date}T${clock(min)}:00Z`;
const bandFor = (v: number): EnergyLevel =>
  v >= 0.66 ? "high" : v >= 0.4 ? "medium" : "low";
const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function goalBlock(goal: Goal, startMin: number): RecurringBlock {
  const days = goal.byDays?.length
    ? goal.byDays
    : spreadDays(goal.cadencePerWeek);
  return {
    uid: `goal-${slug(goal.label)}`,
    title: goal.label,
    kind: "personal",
    activityType: goal.activityType,
    rrule: rruleFor(days),
    startLocal: clock(startMin),
    durationMin: goal.durationMin,
    goal: goal.label,
    energyRequirement: requirementFor(goal.activityType),
    value: 0.6,
    recommendation: `Make real space for ${goal.label} — the things you choose to do are the point, not extras.`,
  };
}

/**
 * Build the base recurring schedule from the profile: a gentle morning start,
 * work blocks on the profile's *own* work days during its *own* work hours,
 * lunch, every goal the user set (uncapped), and a wind-down. The energy science
 * informs ordering, never a hard cap on how much the user wants in a day.
 */
export function buildBaseSchedule(
  profile: OnboardingProfile,
): RecurringBlock[] {
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  const blocks: RecurringBlock[] = [];

  blocks.push({
    uid: "gentle-start",
    title: "Gentle start",
    kind: "movement",
    activityType: "movement",
    rrule: "FREQ=DAILY",
    startLocal: clock(wake + 30),
    durationMin: 30,
    energyRequirement: requirementFor("movement"),
    value: 0.5,
    recommendation:
      "Ease in with some light movement — it wakes the brain and lifts the whole morning.",
  });

  // Work blocks, split around lunch, only on the profile's work days.
  const work = profile.work;
  let lunchMin = Math.min(sleep - 120, wake + 330); // ~5.5h after wake by default
  if (work.days.length) {
    const ws = parseClock(work.start);
    let we = parseClock(work.end);
    if (we <= ws) we += 1440;
    lunchMin = Math.round((ws + we) / 2 - 22);
    blocks.push({
      uid: "work-am",
      title: "Work",
      kind: "work",
      activityType: "focus",
      rrule: rruleFor(work.days),
      startLocal: clock(ws),
      durationMin: Math.max(30, lunchMin - ws),
      energyRequirement: requirementFor("focus"),
      value: 0.7,
      recommendation:
        "Your focused work window — give your most demanding tasks the high-energy hours.",
    });
    blocks.push({
      uid: "work-pm",
      title: "Work",
      kind: "work",
      activityType: "focus",
      rrule: rruleFor(work.days),
      startLocal: clock(lunchMin + 45),
      durationMin: Math.max(30, we - (lunchMin + 45)),
      energyRequirement: requirementFor("focus"),
      value: 0.7,
      recommendation:
        "Carry the afternoon — wrap what matters before you clock off.",
    });
  }

  blocks.push({
    uid: "lunch",
    title: "Lunch",
    kind: "meal",
    activityType: "meal",
    rrule: "FREQ=DAILY",
    startLocal: clock(lunchMin),
    durationMin: 45,
    energyRequirement: requirementFor("meal"),
    value: 0.4,
    recommendation:
      "A proper lunch, away from screens — it pays off this afternoon.",
  });

  // Personal goals — stacked into the free window after work (uncapped).
  const workEndMin =
    parseClock(work.end) <= parseClock(work.start)
      ? parseClock(work.end) + 1440
      : parseClock(work.end);
  const windowStart = work.days.length
    ? Math.max(workEndMin, lunchMin + 90) + 30
    : wake + 240;
  let cursor = windowStart;
  for (const goal of profile.goals) {
    if (cursor + goal.durationMin > sleep - 60) cursor = windowStart; // wrap, allow stacking
    blocks.push(goalBlock(goal, cursor));
    cursor += goal.durationMin + 10;
  }

  blocks.push({
    uid: "wind-down",
    title: "Wind down",
    kind: "personal",
    activityType: "rest",
    rrule: "FREQ=DAILY",
    startLocal: clock(sleep - 60),
    durationMin: 45,
    energyRequirement: requirementFor("rest"),
    value: 0.4,
    recommendation:
      "Wind down gently — dim the lights, ease off screens. Protecting sleep protects tomorrow.",
  });

  return blocks;
}

/** Pick the effective schedule version for `date`: highest priority whose range covers it. */
export function resolveSchedule(
  versions: ScheduleVersion[],
  date: string,
): ScheduleVersion | null {
  const covering = versions.filter(
    (v) =>
      v.validFrom <= date && (v.validUntil == null || date <= v.validUntil),
  );
  if (covering.length === 0) return null;
  return covering.sort((a, b) =>
    b.priority !== a.priority
      ? b.priority - a.priority
      : a.validFrom < b.validFrom
        ? 1
        : -1,
  )[0];
}

function toPlanBlock(
  rb: RecurringBlock,
  date: string,
  curve: number[],
  recurring: boolean,
): PlanBlock {
  const startMin = parseClock(rb.startLocal);
  const endMin = Math.min(startMin + rb.durationMin, 1439);
  return {
    id: `${date}-${rb.uid}`,
    uid: rb.uid,
    recurring,
    title: rb.title,
    start: isoAt(date, startMin),
    end: isoAt(date, endMin),
    kind: rb.kind,
    energy: bandFor(energyAt(curve, startMin)),
    recommendation: rb.recommendation,
    activityType: rb.activityType,
    interest: rb.goal,
    energyRequirement: rb.energyRequirement,
    expectedEnergyDelta: defaultDelta(rb.activityType),
    value: rb.value,
  };
}

/**
 * Expand a schedule's recurring blocks for one date, apply that day's overrides,
 * and compute the predicted energy curve — yielding the same `GeneratedDayPlan`
 * shape clients already consume.
 */
export function expandSchedule(
  schedule: RecurringBlock[],
  profile: OnboardingProfile,
  date: string,
  weather?: WeatherSummary,
  overrides: DayOverride[] = [],
): GeneratedDayPlan {
  const w = weatherMultiplier(weather);
  const baseline = baselineEnergy(profile, date).map((v) => clamp01(v * w));

  const excluded = new Set(
    overrides.filter((o) => o.op === "exclude").map((o) => o.uid),
  );
  const modifyByUid = new Map(
    overrides.filter((o) => o.op === "modify").map((o) => [o.uid, o]),
  );

  let blocks: PlanBlock[] = schedule
    .filter((rb) => occursOn(rb.rrule, date) && !excluded.has(rb.uid))
    .map((rb) => {
      const mod = modifyByUid.get(rb.uid)?.patch;
      const merged: RecurringBlock = mod
        ? {
            ...rb,
            title: mod.title ?? rb.title,
            startLocal: mod.startLocal ?? rb.startLocal,
            durationMin: mod.durationMin ?? rb.durationMin,
            kind: mod.kind ?? rb.kind,
            activityType: mod.activityType ?? rb.activityType,
            recommendation: mod.recommendation ?? rb.recommendation,
            goal: mod.goal ?? rb.goal,
          }
        : rb;
      const block = toPlanBlock(merged, date, baseline, true);
      const outcome = modifyByUid.get(rb.uid)?.patch?.outcome;
      const energy = modifyByUid.get(rb.uid)?.patch?.energy;
      return {
        ...block,
        ...(outcome ? { outcome } : {}),
        ...(energy ? { energy } : {}),
      };
    });

  // One-off added events for the day.
  for (const o of overrides) {
    if (o.op !== "add" || !o.patch) continue;
    const startMin = parseClock(o.patch.startLocal ?? "12:00");
    blocks.push(
      toPlanBlock(
        {
          uid: o.uid,
          title: o.patch.title ?? "Personal time",
          kind: o.patch.kind ?? "personal",
          activityType: o.patch.activityType ?? "other",
          rrule: "FREQ=DAILY",
          startLocal: clock(startMin),
          durationMin: o.patch.durationMin ?? 45,
          goal: o.patch.goal,
          energyRequirement: 0.3,
          value: 0.5,
          recommendation: o.patch.recommendation ?? "",
        },
        date,
        baseline,
        false,
      ),
    );
  }

  blocks = blocks.sort((a, b) => (a.start < b.start ? -1 : 1));
  const withActivity = applyActivityEffects(baseline, blocks);
  const energyCurve: EnergyPoint[] = withActivity.map((value, i) => ({
    minutes: i * SAMPLE_STEP,
    value,
  }));

  return {
    date,
    intro: buildIntro(profile),
    weather,
    targetEvents: blocks.length,
    energyCurve,
    blocks,
  };
}
