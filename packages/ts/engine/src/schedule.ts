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
  TimeWindow,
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
import { GOAL_CONFIG } from "./goal-config.js";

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

const cap = (s: string): string =>
  s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

/** A goal's recurring block at a chosen start, on the days it could be placed. */
function goalBlock(
  goal: Goal,
  startMin: number,
  days: Weekday[],
): RecurringBlock {
  const cfg = GOAL_CONFIG[goal.category];
  return {
    uid: `goal-${slug(goal.label)}`,
    title: cap(goal.label),
    kind: cfg.kind,
    activityType: cfg.activityType,
    rrule: rruleFor(days),
    startLocal: clock(startMin),
    durationMin: goal.durationMin,
    goal: goal.label,
    category: goal.category,
    energyRequirement: cfg.energyReq,
    value: 0.6,
    recommendation: cfg.copy(goal.label),
  };
}

type Interval = [number, number];
const isFree = (ivs: Interval[], s: number, e: number): boolean =>
  !ivs.some(([a, b]) => s < b && a < e);

/**
 * Build the base recurring schedule: fixed anchors (commitments, gentle start,
 * lunch, wind-down) first, then place each goal into the best free slot across
 * its days — energy- and preference-aware, never overlapping (docs/ENERGY_MODEL §6).
 * Overflow is honest: a goal that fits no slot is left out (see `unplacedGoals`).
 */
export function buildBaseSchedule(
  profile: OnboardingProfile,
): RecurringBlock[] {
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  const dayEnd = Math.min(sleep, 1439);
  const L = sleep - wake;
  const blocks: RecurringBlock[] = [];

  // Per-weekday occupancy so goals never land on an anchor or each other.
  const busy: Record<Weekday, Interval[]> = {
    MO: [],
    TU: [],
    WE: [],
    TH: [],
    FR: [],
    SA: [],
    SU: [],
  };
  const markBusy = (days: Weekday[], s: number, e: number) => {
    for (const d of days.length ? days : ORDER) busy[d].push([s, e]);
  };

  // Gentle start (daily).
  const gentleS = wake + 30;
  blocks.push({
    uid: "gentle-start",
    title: "Gentle start",
    kind: "movement",
    activityType: "movement",
    rrule: "FREQ=DAILY",
    startLocal: clock(gentleS),
    durationMin: 30,
    energyRequirement: requirementFor("movement"),
    value: 0.5,
    recommendation:
      "Ease in with some light movement — it wakes the brain and lifts the whole morning.",
  });
  markBusy(ORDER, gentleS, gentleS + 30);

  // Lunch (daily, midday).
  const lunchMin = Math.min(dayEnd - 90, Math.max(wake + 240, 12 * 60 + 30));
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
  markBusy(ORDER, lunchMin, lunchMin + 45);

  // Commitments (work / school / class …) — split around lunch when they span it.
  profile.commitments.forEach((c, i) => {
    if (!c.days.length) return;
    const cs = parseClock(c.start);
    let ce = parseClock(c.end);
    if (ce <= cs) ce += 1440;
    const baseUid = `commit-${slug(c.label || c.type)}-${i}`;
    const segs: Interval[] =
      cs < lunchMin && lunchMin + 45 < ce
        ? [
            [cs, lunchMin],
            [lunchMin + 45, ce],
          ]
        : [[cs, ce]];
    segs.forEach(([s, e], j) => {
      blocks.push({
        uid: segs.length > 1 ? `${baseUid}-${j}` : baseUid,
        title: cap(c.label),
        kind: "work",
        activityType: "focus",
        rrule: rruleFor(c.days),
        startLocal: clock(s),
        durationMin: Math.max(15, e - s),
        energyRequirement: requirementFor("focus"),
        value: 0.7,
        recommendation: c.location
          ? `${cap(c.label)} — at ${c.location}.`
          : `${cap(c.label)}.`,
      });
    });
    // Reserve the commute buffer around the commitment so nothing is scheduled
    // into the time it takes to get there and back.
    const commute = c.commuteMin ?? 0;
    markBusy(c.days, cs - commute, ce + commute);
  });

  // Wind down (daily).
  const wdS = sleep - 60;
  blocks.push({
    uid: "wind-down",
    title: "Wind down",
    kind: "personal",
    activityType: "rest",
    rrule: "FREQ=DAILY",
    startLocal: clock(wdS),
    durationMin: 45,
    energyRequirement: requirementFor("rest"),
    value: 0.4,
    recommendation:
      "Wind down gently — dim the lights, ease off screens. Protecting sleep protects tomorrow.",
  });
  markBusy(ORDER, wdS, sleep);

  // Representative energy curve (circadian shape is date-independent).
  const curve = baselineEnergy(profile, "2026-06-15");

  // The window a goal should land in: the user's pick, else the category's
  // research-backed default (ENERGY_MODEL §6).
  const effectiveWindow = (goal: Goal): TimeWindow =>
    goal.preferredWindow !== "anytime"
      ? goal.preferredWindow
      : GOAL_CONFIG[goal.category].defaultWindow;

  const windowBand = (w: TimeWindow): Interval => {
    switch (w) {
      case "morning":
        return [wake, wake + L * 0.25];
      case "midday":
        return [wake + L * 0.25, wake + L * 0.5];
      case "afternoon":
        return [wake + L * 0.5, wake + L * 0.75];
      case "evening":
        return [wake + L * 0.75, sleep];
      default:
        return [wake, sleep];
    }
  };

  // Place goals most-constrained first (specific window, higher demand, longer).
  const sorted = [...profile.goals].sort((a, b) => {
    const aw = effectiveWindow(a) !== "anytime" ? 1 : 0;
    const bw = effectiveWindow(b) !== "anytime" ? 1 : 0;
    if (aw !== bw) return bw - aw;
    const ar = GOAL_CONFIG[a.category].energyReq;
    const br = GOAL_CONFIG[b.category].energyReq;
    if (ar !== br) return br - ar;
    return b.durationMin - a.durationMin;
  });

  for (const goal of sorted) {
    const cfg = GOAL_CONFIG[goal.category];
    const wantDays = goal.byDays?.length
      ? goal.byDays
      : spreadDays(goal.cadencePerWeek);
    const dur = goal.durationMin;
    const commute = goal.commuteMin ?? 0;
    const latest = sleep - cfg.avoidBeforeSleepMin;
    const [wb0, wb1] = windowBand(effectiveWindow(goal));
    let best: { s: number; days: Weekday[]; score: number } | null = null;
    // The slot must leave room for the commute on both sides (travel there & back).
    for (
      let s = wake + commute;
      s + dur + commute <= Math.min(dayEnd, latest);
      s += 15
    ) {
      const e = s + dur;
      const freeDays = wantDays.filter((d) =>
        isFree(busy[d], s - commute, e + commute),
      );
      if (!freeDays.length) continue;
      const mid = s + dur / 2;
      const en = energyAt(curve, mid % 1440);
      const energyScore =
        cfg.energyBias === "high"
          ? en
          : cfg.energyBias === "low"
            ? 1 - en
            : 1 - Math.abs(en - 0.5);
      const inWindow = mid >= wb0 && mid <= wb1 ? 1 : 0;
      const earliness = (sleep - s) / (L * 100); // gentle tiebreak: earlier wins
      const score = inWindow * 3 + energyScore + earliness;
      if (
        !best ||
        freeDays.length > best.days.length ||
        (freeDays.length === best.days.length && score > best.score)
      ) {
        best = { s, days: freeDays, score };
      }
    }
    if (!best) continue; // unplaced — surfaced by the client via `unplacedGoals`
    blocks.push(goalBlock(goal, best.s, best.days));
    markBusy(best.days, best.s - commute, best.s + dur + commute);
  }

  return blocks;
}

/** Goal labels the engine couldn't fit anywhere in the week ("didn't fit" advisory). */
export function unplacedGoals(profile: OnboardingProfile): string[] {
  const placed = new Set(
    buildBaseSchedule(profile)
      .map((b) => b.goal)
      .filter(Boolean),
  );
  return profile.goals.map((g) => g.label).filter((l) => !placed.has(l));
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
    category: rb.category,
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
            category: mod.category ?? rb.category,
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
          category: o.patch.category,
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
