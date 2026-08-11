// The compact derived health snapshot (never raw samples) and the
// plugin-shaped inputs it is derived from.

import { z } from "zod";
import { ClockTime } from "./core.js";

// ── Device health (compact derived snapshot — never raw samples) ─────────────
//
// The native client reads HealthKit / Health Connect locally and reduces it
// to this summary (docs/ENERGY_MODEL.md "Sleep, recovery & device signals").
// In hosted/self-hosted mode the snapshot rides the plan request — it is
// request-scoped and never persisted server-side. Every inner field is
// optional so partial permission grants degrade per-metric.

/** Last night's sleep, reduced to what the energy model needs. */
export const HealthLastNight = z.object({
  /** Session bounds, epoch ms. */
  start: z.number(),
  end: z.number(),
  /** Minutes actually asleep (stage-summed; falls back to end−start). */
  asleepMin: z.number().min(0),
  inBedMin: z.number().min(0),
  /** asleep / inBed ∈ [0,1]. */
  efficiency: z.number().min(0).max(1),
  /** Device-local wake clock "HH:MM" — anchors today's grogginess dip. */
  wakeClock: ClockTime,
});
export type HealthLastNight = z.infer<typeof HealthLastNight>;

/** One night's total sleep, for the debt window. */
export const HealthNight = z.object({
  /** The day the sleep *ended* on. */
  date: z.iso.date(),
  asleepMin: z.number().min(0),
  /** Stage breakdown, when the device recorded stages (Apple Watch & co):
   *  deep + rem + light sum to ~asleepMin; awake is the in-night wake time
   *  on top. Absent for phone-only "asleep" sessions. */
  deepMin: z.number().min(0).optional(),
  remMin: z.number().min(0).optional(),
  lightMin: z.number().min(0).optional(),
  awakeMin: z.number().min(0).optional(),
});
export type HealthNight = z.infer<typeof HealthNight>;

/** Recency-weighted shortfall vs age-based need over ≤14 nights. */
export const SleepDebt = z.object({
  /** Weighted debt in hours (display-capped by the UI, not here). */
  hours: z.number().min(0),
  /** Normalized severity ∈ [0,1] — 1 at ≈10h weighted debt. */
  index: z.number().min(0).max(1),
  avgNightlyMin: z.number().min(0),
  lastNightMin: z.number().min(0).optional(),
  /** Recent 7 nights vs the prior 7 (±15 min threshold). */
  trend: z.enum(["improving", "steady", "worsening"]),
});
export type SleepDebt = z.infer<typeof SleepDebt>;

/** An actual logged workout (yesterday/today) — drives observed boost kernels. */
export const HealthWorkoutSummary = z.object({
  start: z.number(),
  end: z.number(),
  activityType: z.string(),
  durationSec: z.number().min(0),
  kcal: z.number().min(0).optional(),
});
export type HealthWorkoutSummary = z.infer<typeof HealthWorkoutSummary>;

/** One day's workout aggregate — the cadence-history row (Goals tab chart). */
export const HealthWorkoutDay = z.object({
  date: z.iso.date(),
  sessions: z.number().int().min(0),
  minutes: z.number().min(0),
});
export type HealthWorkoutDay = z.infer<typeof HealthWorkoutDay>;

/** A daytime nap (a sleep session after the main night) — boosts the curve
 *  and pays a little debt back. */
export const HealthNap = z.object({
  start: z.number(),
  end: z.number(),
  asleepMin: z.number().min(0),
});
export type HealthNap = z.infer<typeof HealthNap>;

/**
 * The user's *observed* sleep rhythm — circular medians of actual onset/wake
 * clocks over ≤14 nights. When `stable`, the physiology (grogginess anchor,
 * melatonin window, bedtime guidance, nap windows) follows THIS instead of
 * the profile clock — which is what makes night-shift schedules work.
 */
export const SleepPattern = z.object({
  /** Median sleep-onset clock, minutes of day (mod 1440). */
  onsetMin: z.number().min(0).max(1439),
  /** Median wake clock, minutes of day (mod 1440). */
  wakeMin: z.number().min(0).max(1439),
  /** Nights the medians are built from. */
  nights: z.number().int().min(0),
  /** ≥5 nights with ≤90 min spread — trustworthy enough to re-anchor. */
  stable: z.boolean(),
  /** Median absolute deviation of the onsets (min) — feeds entrainment. */
  spreadMin: z.number().min(0).optional(),
  /** Onsets split into two far-apart clusters (shift nights vs days off) —
   *  the schedule flips, so circadian entrainment stays low. */
  flipping: z.boolean().optional(),
});
export type SleepPattern = z.infer<typeof SleepPattern>;

/**
 * Tonight's sleep recommendation — computed live (now-dependent) by the
 * client and the chat, never baked into cached plans.
 */
export const SleepGuidance = z.object({
  /** Recommended lights-out, clock minutes (mod 1440). */
  bedtimeMin: z.number().min(0).max(1439),
  /** Implied wake = bedtime + need, clock minutes (mod 1440). */
  wakeMin: z.number().min(0).max(1439),
  /** True when the implied wake lands past midnight (the next day). */
  wakeNextDay: z.boolean(),
  /** Melatonin window, clock minutes; may wrap midnight. */
  melatonin: z.object({
    startMin: z.number().min(0).max(1439),
    endMin: z.number().min(0).max(1439),
  }),
  basis: z.enum(["observed", "profile"]),
  /** upcoming → normal; sliding → past the window, recommendation keeps
   *  moving ahead of "now" (the implied wake moves with it); next-cycle →
   *  the night is gone (all-nighter/shift) — the pair ROLLS FORWARD to the
   *  coming cycle's bedtime + wake instead of disappearing. */
  state: z.enum(["upcoming", "sliding", "next-cycle"]),
  /** Rough minutes of debt a full night at this bedtime pays back. */
  paysBackMin: z.number().min(0).optional(),
});
export type SleepGuidance = z.infer<typeof SleepGuidance>;

/**
 * Morning readiness vs the user's own rolling baseline. HRV is platform-
 * method-specific (SDNN on iOS, RMSSD on Android) — only the deviation from
 * the same device's baseline is meaningful, never the absolute value.
 */
export const HealthReadiness = z.object({
  restingHr: z.number().optional(),
  restingHrBaseline: z.number().optional(),
  hrvMs: z.number().optional(),
  hrvBaselineMs: z.number().optional(),
});
export type HealthReadiness = z.infer<typeof HealthReadiness>;

/** The compact health summary a client derives on-device. */
export const HealthSnapshot = z.object({
  /** When the snapshot was built, epoch ms. */
  capturedAt: z.number(),
  /** Device UTC offset (minutes) at capture — interprets the epoch fields. */
  tzOffsetMin: z.number().int(),
  lastNight: HealthLastNight.optional(),
  nights: z.array(HealthNight).default([]),
  sleepDebt: SleepDebt.optional(),
  workouts: z.array(HealthWorkoutSummary).default([]),
  naps: z.array(HealthNap).default([]),
  pattern: SleepPattern.optional(),
  readiness: HealthReadiness.optional(),
  /** Per-day workout aggregates (≤14 days) — the workout-cadence chart. */
  workoutHistory: z.array(HealthWorkoutDay).optional(),
});
export type HealthSnapshot = z.infer<typeof HealthSnapshot>;

/** A short, warm, deterministic recommendation for the avatar menu. */
export const HealthInsight = z.object({
  id: z.string(),
  kind: z.enum([
    "sleep-debt",
    "slow-start",
    "wind-down",
    "bedtime",
    "rhythm",
    "anchor-sleep",
    "workout-boost",
    "readiness",
    "nap",
  ]),
  icon: z.enum(["moon", "sunrise", "activity", "heart", "sparkles", "alarm"]),
  title: z.string(),
  body: z.string(),
});
export type HealthInsight = z.infer<typeof HealthInsight>;

// Structural mirrors of the plugin's outputs — inputs to the snapshot
// builder in @pendi/engine, so neither types nor engine import plugin code.

/** A sleep-stage span as the device reports it. */
export interface SleepStageSampleLike {
  stage: string;
  start: number;
  end: number;
}
/** A sleep session as the device reports it. */
export interface SleepSessionLike {
  start: number;
  end: number;
  /** Recording app/device — dedups phone-vs-watch double records. */
  source?: string;
  stages?: SleepStageSampleLike[];
}
/** A workout as the device reports it. */
export interface WorkoutLike {
  start: number;
  end: number;
  activityType?: string;
  durationSec?: number;
  calories?: number;
}
/** One day-bucketed scalar (resting HR bpm / HRV ms), bucket start epoch ms. */
export interface DailyValueLike {
  start: number;
  value: number;
}
