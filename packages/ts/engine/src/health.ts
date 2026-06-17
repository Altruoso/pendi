/**
 * Device-health reduction — raw HealthKit / Health Connect readings → the
 * compact `HealthSnapshot` the energy model consumes. Pure functions; the
 * caller passes `nowMs` + `tzOffsetMin`, nothing here reads the clock.
 * docs/ENERGY_MODEL.md §2b (sleep, recovery & device signals).
 */
import type {
  DailyValueLike,
  HealthLastNight,
  HealthNap,
  HealthNight,
  HealthReadiness,
  HealthSnapshot,
  HealthWorkoutDay,
  HealthWorkoutSummary,
  SleepDebt,
  SleepPattern,
  SleepSessionLike,
  WorkoutLike,
} from "@pendi/types";
import { WORKOUT_TUNING } from "./catalog.js";

/** Age-banded nightly sleep need (minutes) — adult default 8h. */
export function sleepNeedMin(age: number): number {
  if (age < 18) return 540;
  if (age >= 65) return 450;
  return 480;
}

// Debt is a recency-weighted shortfall: last night counts fully, a night
// `DEBT_HALF_LIFE_NIGHTS` ago counts half (Van Dongen 2003 — restriction
// accumulates, recovery washes old debt out). Index saturates at 10 h.
const DEBT_HALF_LIFE_NIGHTS = 5;
const DEBT_FULL_HOURS = 10;
const DEBT_WINDOW_NIGHTS = 14;
const TREND_THRESHOLD_MIN = 15;

/** Stages that count as actually asleep (vs awake/inBed/outOfBed). */
const ASLEEP_STAGES = new Set(["light", "deep", "rem", "asleep"]);

const DAY_MS = 86_400_000;

/** Local "YYYY-MM-DD" of an epoch instant given the device UTC offset. */
export function localDateOf(epochMs: number, tzOffsetMin: number): string {
  return new Date(epochMs + tzOffsetMin * 60_000).toISOString().slice(0, 10);
}

/** Local "HH:MM" of an epoch instant given the device UTC offset. */
export function localClockOf(epochMs: number, tzOffsetMin: number): string {
  return new Date(epochMs + tzOffsetMin * 60_000).toISOString().slice(11, 16);
}

/** Local minutes-of-day of an epoch instant given the device UTC offset. */
export function localMinutesOf(epochMs: number, tzOffsetMin: number): number {
  const d = new Date(epochMs + tzOffsetMin * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** Minutes actually asleep in a session — stage-summed, else end−start. */
function asleepMinutes(session: SleepSessionLike): number {
  const stages = session.stages ?? [];
  const stageMin =
    stages
      .filter((s) => ASLEEP_STAGES.has(s.stage))
      .reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0) / 60_000;
  if (stageMin > 0) return stageMin;
  return Math.max(0, session.end - session.start) / 60_000;
}

/** The main (longest-asleep) session per local end-day — the "night". */
function mainSessionPerDay(
  sessions: SleepSessionLike[],
  tzOffsetMin: number,
): Map<string, SleepSessionLike> {
  const byDate = new Map<string, SleepSessionLike>();
  for (const s of sessions) {
    if (s.end <= s.start) continue;
    const date = localDateOf(s.end, tzOffsetMin);
    const cur = byDate.get(date);
    if (!cur || asleepMinutes(s) > asleepMinutes(cur)) byDate.set(date, s);
  }
  return byDate;
}

/**
 * Sessions → per-night totals. A session belongs to the local day it *ends*
 * (the 23:30→07:10 night is "today"). Phones and watches both record the
 * same night, so totals are grouped per source and the richest source wins
 * per day — never summed across sources.
 */
export function nightsFromSessions(
  sessions: SleepSessionLike[],
  tzOffsetMin: number,
): HealthNight[] {
  interface Tally {
    min: number;
    deep: number;
    rem: number;
    light: number;
    awake: number;
    staged: boolean;
  }
  const stageMinOf = (s: SleepSessionLike, names: readonly string[]): number =>
    (s.stages ?? [])
      .filter((st) => names.includes(st.stage))
      .reduce((sum, st) => sum + Math.max(0, st.end - st.start), 0) / 60_000;
  const bySource = new Map<string, Tally>(); // "date source" -> tally
  for (const s of sessions) {
    if (s.end <= s.start) continue;
    const key = `${localDateOf(s.end, tzOffsetMin)} ${s.source ?? ""}`;
    const cur = bySource.get(key) ?? {
      min: 0,
      deep: 0,
      rem: 0,
      light: 0,
      awake: 0,
      staged: false,
    };
    cur.min += asleepMinutes(s);
    const deep = stageMinOf(s, ["deep"]);
    const rem = stageMinOf(s, ["rem"]);
    // Unstaged "asleep" folds into light/core - sleep with no label.
    const light = stageMinOf(s, ["light", "asleep"]);
    cur.deep += deep;
    cur.rem += rem;
    cur.light += light;
    cur.awake += stageMinOf(s, ["awake"]);
    if (deep + rem > 0) cur.staged = true;
    bySource.set(key, cur);
  }
  // Richest source wins the night WHOLE - totals and breakdown travel
  // together, never mixed across sources.
  const byDate = new Map<string, Tally>();
  for (const [key, tally] of bySource) {
    const date = key.slice(0, key.indexOf(" "));
    const cur = byDate.get(date);
    if (!cur || tally.min > cur.min) byDate.set(date, tally);
  }
  return [...byDate]
    .map(([date, t]) => ({
      date,
      asleepMin: Math.round(t.min),
      ...(t.staged
        ? {
            deepMin: Math.round(t.deep),
            remMin: Math.round(t.rem),
            lightMin: Math.round(t.light),
            awakeMin: Math.round(t.awake),
          }
        : {}),
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Recency-weighted sleep debt over the last ≤14 nights. */
export function computeSleepDebt(
  nights: HealthNight[],
  age: number,
): SleepDebt | undefined {
  if (nights.length === 0) return undefined;
  const need = sleepNeedMin(age);
  const sorted = [...nights]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-DEBT_WINDOW_NIGHTS);
  const newest = Date.parse(`${sorted[sorted.length - 1].date}T00:00:00Z`);

  let weightedDebtMin = 0;
  for (const night of sorted) {
    const nightsAgo = Math.round(
      (newest - Date.parse(`${night.date}T00:00:00Z`)) / DAY_MS,
    );
    const weight = 0.5 ** (nightsAgo / DEBT_HALF_LIFE_NIGHTS);
    weightedDebtMin += Math.max(0, need - night.asleepMin) * weight;
  }
  const hours = weightedDebtMin / 60;

  // Trend: mean shortfall over the newest 7 vs the 7 before (needs ≥10
  // nights to say anything; otherwise "steady").
  let trend: SleepDebt["trend"] = "steady";
  if (sorted.length >= 10) {
    const shortfall = (n: HealthNight) => Math.max(0, need - n.asleepMin);
    const recent = sorted.slice(-7);
    const prior = sorted.slice(0, -7);
    const mean = (xs: number[]) =>
      xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    const diff = mean(recent.map(shortfall)) - mean(prior.map(shortfall));
    if (diff <= -TREND_THRESHOLD_MIN) trend = "improving";
    else if (diff >= TREND_THRESHOLD_MIN) trend = "worsening";
  }

  const avgNightlyMin =
    sorted.reduce((sum, n) => sum + n.asleepMin, 0) / sorted.length;
  return {
    hours: Math.round(hours * 10) / 10,
    index: Math.min(1, Math.max(0, hours / DEBT_FULL_HOURS)),
    avgNightlyMin: Math.round(avgNightlyMin),
    lastNightMin: sorted[sorted.length - 1].asleepMin,
    trend,
  };
}

/** Median of a non-empty list. */
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Robust center of clock times (minutes mod 1440) — clock arithmetic wraps,
 * so 23:30 and 00:30 must center on 00:00, never 12:00. Circular mean
 * (atan2 of the summed unit vectors) finds the neighborhood; re-centering
 * every sample to ±720 min around it and taking the plain median makes the
 * estimate outlier-robust. `spreadMin` is the median absolute deviation.
 */
export function circularCenterMin(minutes: number[]): {
  center: number;
  spreadMin: number;
} {
  if (minutes.length === 0) return { center: 0, spreadMin: Infinity };
  const toAngle = (m: number) => (m / 1440) * 2 * Math.PI;
  const sumSin = minutes.reduce((s, m) => s + Math.sin(toAngle(m)), 0);
  const sumCos = minutes.reduce((s, m) => s + Math.cos(toAngle(m)), 0);
  const meanMin =
    ((Math.atan2(sumSin, sumCos) / (2 * Math.PI)) * 1440 + 1440) % 1440;
  // Signed distance from the mean on the 24h circle, ∈ [−720, 720).
  const recentered = minutes.map(
    (m) => ((((m - meanMin + 720) % 1440) + 1440) % 1440) - 720,
  );
  const offset = median(recentered);
  const center = (((meanMin + offset) % 1440) + 1440) % 1440;
  const spreadMin = median(recentered.map((r) => Math.abs(r - offset)));
  return { center: Math.round(center), spreadMin };
}

// Pattern stability — enough consistent nights to re-anchor the physiology.
const PATTERN_MIN_NIGHTS = 5;
const PATTERN_MAX_SPREAD_MIN = 90;
/** Onset clusters this far apart (each ≥2 nights) → the schedule flips. */
const FLIP_GAP_MIN = 180;

/**
 * Detects a bimodal onset pattern — shift-night sleep vs days-off sleep.
 * Recenter the onsets around their circular mean, sort, and look for the
 * largest gap: a ≥3 h split with at least two nights on each side means the
 * schedule flips (and the body clock never settles).
 */
function detectFlipping(onsets: number[]): boolean {
  if (onsets.length < 4) return false;
  const { center } = circularCenterMin(onsets);
  const recentered = onsets
    .map((m) => ((((m - center + 720) % 1440) + 1440) % 1440) - 720)
    .sort((a, b) => a - b);
  let bestGap = 0;
  let splitAt = -1;
  for (let i = 1; i < recentered.length; i++) {
    const gap = recentered[i] - recentered[i - 1];
    if (gap > bestGap) {
      bestGap = gap;
      splitAt = i;
    }
  }
  return (
    bestGap >= FLIP_GAP_MIN && splitAt >= 2 && recentered.length - splitAt >= 2
  );
}

/**
 * The observed sleep rhythm from per-night main-session onset/wake clocks.
 * Returns undefined below 3 nights (not even worth showing); `stable` flips
 * at ≥5 nights with ≤90 min spread on BOTH onset and wake. `spreadMin` and
 * `flipping` feed the entrainment estimate (§2d).
 */
export function sleepPatternFrom(
  clocks: { onsetMin: number; wakeMin: number }[],
): SleepPattern | undefined {
  if (clocks.length < 3) return undefined;
  const onsets = clocks.map((c) => c.onsetMin);
  const onset = circularCenterMin(onsets);
  const wake = circularCenterMin(clocks.map((c) => c.wakeMin));
  return {
    onsetMin: onset.center,
    wakeMin: wake.center,
    nights: clocks.length,
    stable:
      clocks.length >= PATTERN_MIN_NIGHTS &&
      onset.spreadMin <= PATTERN_MAX_SPREAD_MIN &&
      wake.spreadMin <= PATTERN_MAX_SPREAD_MIN,
    spreadMin: Math.round(Math.max(onset.spreadMin, wake.spreadMin)),
    flipping: detectFlipping(onsets),
  };
}

/**
 * Today's value + a baseline (median of prior days) from day buckets.
 * Baselines need ≥3 prior days — a fresh install shouldn't judge readiness.
 */
function latestWithBaseline(
  buckets: DailyValueLike[],
  todayLocal: string,
  tzOffsetMin: number,
): { value?: number; baseline?: number } {
  const today = buckets.filter(
    (b) => localDateOf(b.start, tzOffsetMin) === todayLocal,
  );
  const prior = buckets.filter(
    (b) => localDateOf(b.start, tzOffsetMin) < todayLocal,
  );
  return {
    value: today.length ? today[today.length - 1].value : undefined,
    baseline: prior.length >= 3 ? median(prior.map((b) => b.value)) : undefined,
  };
}

/** Raw inputs — structural mirrors of the plugin outputs; all optional so
 *  partial permission grants degrade per-metric. */
export interface HealthSnapshotInputs {
  sleepSessions?: SleepSessionLike[] | null;
  workouts?: WorkoutLike[] | null;
  /** Day-bucketed resting heart rate (bpm). */
  restingHeartRate?: DailyValueLike[] | null;
  /** Day-bucketed HRV (ms; SDNN on iOS, RMSSD on Android). */
  heartRateVariability?: DailyValueLike[] | null;
  /** Day-bucketed step counts — the always-on activity signal. */
  dailySteps?: DailyValueLike[] | null;
  /** For the sleep-need table; defaults to adult. */
  age?: number;
}

/** Reduce raw device readings to the compact snapshot. */
export function buildHealthSnapshot(
  inputs: HealthSnapshotInputs,
  nowMs: number,
  tzOffsetMin: number,
): HealthSnapshot {
  const today = localDateOf(nowMs, tzOffsetMin);
  const sessions = inputs.sleepSessions ?? [];
  const nights = nightsFromSessions(sessions, tzOffsetMin);

  // The observed rhythm: circular medians of the main session's onset/wake
  // clocks per day — what the physiology re-anchors on when stable.
  const mains = mainSessionPerDay(sessions, tzOffsetMin);
  const pattern = sleepPatternFrom(
    [...mains.values()].map((s) => ({
      onsetMin: localMinutesOf(s.start, tzOffsetMin),
      wakeMin: localMinutesOf(s.end, tzOffsetMin),
    })),
  );

  // Last night = the longest session ending today; anything that *starts*
  // after that night ends is a nap. Pre-main fragments (a broken night) stay
  // part of the night via the per-source totals above.
  let lastNight: HealthLastNight | undefined;
  const naps: HealthNap[] = [];
  const todays = sessions.filter(
    (s) => s.end > s.start && localDateOf(s.end, tzOffsetMin) === today,
  );
  if (todays.length) {
    const main = mains.get(today)!;
    const inBedMin = Math.max(1, (main.end - main.start) / 60_000);
    const asleepMin = Math.min(asleepMinutes(main), inBedMin);
    lastNight = {
      start: main.start,
      end: main.end,
      asleepMin: Math.round(asleepMin),
      inBedMin: Math.round(inBedMin),
      efficiency: Math.min(1, asleepMin / inBedMin),
      wakeClock: localClockOf(main.end, tzOffsetMin),
    };
    for (const s of todays) {
      if (s === main || s.start < main.end) continue;
      const min = Math.round(asleepMinutes(s));
      if (min >= 10) naps.push({ start: s.start, end: s.end, asleepMin: min });
    }
    naps.sort((a, b) => a.end - b.end);
  }

  const workouts: HealthWorkoutSummary[] = (inputs.workouts ?? [])
    .filter((w) => w.end > w.start && nowMs - w.end < 36 * 3_600_000)
    .map((w) => ({
      start: w.start,
      end: w.end,
      activityType: w.activityType ?? "other",
      durationSec: w.durationSec ?? (w.end - w.start) / 1000,
      kcal: w.calories,
    }));

  // The activity ledger, one row per local day: logged workout minutes and
  // the step-derived moderate-walking floor (~100 steps/min, Tudor-Locke
  // 2018) — whichever is larger speaks. Steps record themselves; nobody
  // should have to hand-log a walk for the movement chart to see it.
  const byDay = new Map<string, { sessions: number; workoutMin: number }>();
  for (const w of inputs.workouts ?? []) {
    if (w.end <= w.start) continue;
    const day = localDateOf(w.start, tzOffsetMin);
    const cur = byDay.get(day) ?? { sessions: 0, workoutMin: 0 };
    cur.sessions += 1;
    cur.workoutMin += (w.durationSec ?? (w.end - w.start) / 1000) / 60;
    byDay.set(day, cur);
  }
  const stepMinByDay = new Map<string, number>();
  for (const b of inputs.dailySteps ?? []) {
    const day = localDateOf(b.start, tzOffsetMin);
    stepMinByDay.set(
      day,
      (stepMinByDay.get(day) ?? 0) +
        b.value / WORKOUT_TUNING.stepsPerModerateMin,
    );
  }
  const historyDays = [
    ...new Set([...byDay.keys(), ...stepMinByDay.keys()]),
  ].sort();
  const workoutHistory: HealthWorkoutDay[] = historyDays
    .filter((d) => d <= today)
    .slice(-14)
    .map((d) => {
      const w = byDay.get(d) ?? { sessions: 0, workoutMin: 0 };
      const stepMin = stepMinByDay.get(d) ?? 0;
      return {
        date: d,
        sessions: w.sessions,
        minutes: Math.round(Math.max(w.workoutMin, stepMin)),
      };
    })
    .filter((d) => d.minutes > 0 || d.sessions > 0);

  const rhr = latestWithBaseline(
    inputs.restingHeartRate ?? [],
    today,
    tzOffsetMin,
  );
  const hrv = latestWithBaseline(
    inputs.heartRateVariability ?? [],
    today,
    tzOffsetMin,
  );
  const readiness: HealthReadiness | undefined =
    rhr.value != null || hrv.value != null
      ? {
          restingHr: rhr.value,
          restingHrBaseline: rhr.baseline,
          hrvMs: hrv.value,
          hrvBaselineMs: hrv.baseline,
        }
      : undefined;

  return {
    capturedAt: nowMs,
    tzOffsetMin,
    lastNight,
    nights,
    sleepDebt: computeSleepDebt(nights, inputs.age ?? 30),
    workouts,
    ...(workoutHistory.length ? { workoutHistory } : {}),
    naps,
    pattern,
    readiness,
  };
}
