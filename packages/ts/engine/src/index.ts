/**
 * @pendi/engine — the pure day-planning engine. Runs identically on the server
 * (API, for the web client) and on-device (native, offline). No I/O, no secrets.
 * The science is documented in docs/ENERGY_MODEL.md and implemented here 1:1.
 */
import type {
  OnboardingProfile,
  WeatherSummary,
  GeneratedDayPlan,
  EnergyPoint,
} from "@pendi/types";
import {
  baselineEnergy,
  applyActivityEffects,
  weatherMultiplier,
  SAMPLE_STEP,
} from "./energy-model.js";
import {
  buildBaseSchedule,
  expandSchedule,
  type ExpandOptions,
} from "./schedule.js";

export * from "./energy-model.js";
export * from "./activities.js";
export * from "./recommender.js";
export * from "./day-structure.js";
export * from "./schedule.js";
export * from "./goal-config.js";
export * from "./resolve-day.js";
export * from "./substitutions.js";

const clamp = (x: number) => Math.max(0, Math.min(1, x));

function toCurve(values: number[]): EnergyPoint[] {
  return values.map((value, i) => ({ minutes: i * SAMPLE_STEP, value }));
}

/**
 * Generate a day for a profile with no stored schedule: build the base recurring
 * schedule and expand it for `date`. The persisted path resolves a stored
 * schedule version + that day's overrides and calls `expandSchedule` directly.
 */
export function generateDayPlan(
  profile: OnboardingProfile,
  date: string,
  weather?: WeatherSummary,
  opts: ExpandOptions = {},
): GeneratedDayPlan {
  return expandSchedule(
    buildBaseSchedule(profile),
    profile,
    date,
    weather,
    [],
    opts,
  );
}

/**
 * Re-predict the rest of the day after the user logs how blocks actually went
 * (each block's `outcome`). Same profile + blocks, fresh activity effects.
 */
export function repredict(
  profile: OnboardingProfile,
  plan: GeneratedDayPlan,
  weather?: WeatherSummary,
): GeneratedDayPlan {
  const w = weatherMultiplier(weather);
  const base = baselineEnergy(profile, plan.date).map((v) => clamp(v * w));
  const withActivity = applyActivityEffects(base, plan.blocks);
  return { ...plan, energyCurve: toCurve(withActivity) };
}
