/**
 * @pendi/engine — the pure day-planning engine. Runs identically on the server
 * (API, for the web client) and on-device (native, offline). No I/O, no secrets.
 * The science is documented in docs/ENERGY_MODEL.md and implemented here 1:1.
 */
import type {
  OnboardingProfile,
  WeatherSummary,
  GeneratedDayPlan,
  HealthSnapshot,
} from "@pendi/types";
import { predictEnergy } from "./energy-model.js";
import {
  buildBaseSchedule,
  expandSchedule,
  type ExpandOptions,
} from "./schedule.js";

export * from "./energy-model.js";
export * from "./cutoffs.js";
export * from "./activities.js";
export * from "./recommender.js";
export * from "./day-structure.js";
export * from "./focus-style.js";
export * from "./schedule.js";
export * from "./capacity.js";
export * from "./goal-config.js";
export * from "./resolve-day.js";
export * from "./substitutions.js";
export * from "./health.js";
export * from "./health-insights.js";
export * from "./sleep-guidance.js";
export * from "./pursuits.js";
export * from "./media-pursuits.js";
export * from "./media-heal.js";
export * from "./exam-planner.js";
export * from "./projects.js";
export * from "./rhythms.js";
export * from "./retention.js";
export * from "./backlog.js";
export * from "./fulfillment.js";
export * from "./urgency.js";
export * from "./cycle-donut.js";
export * from "./pursuit-context.js";
export * from "./health-context.js";
export * from "./tracker-signals.js";
export * from "./tracker-derive.js";
export * from "./ics-parse.js";
export * from "./color.js";
export * from "./app-css-tokens.js";
export { today, todayInTz, addDays, blockSlug } from "./time.js";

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
 * (each block's `outcome`). Same profile + blocks, fresh activity effects —
 * the one §2 curve pipeline (energy-model.ts `predictEnergy`).
 */
export function repredict(
  profile: OnboardingProfile,
  plan: GeneratedDayPlan,
  weather?: WeatherSummary,
  health?: HealthSnapshot,
): GeneratedDayPlan {
  return {
    ...plan,
    energyCurve: predictEnergy(profile, plan.date, plan.blocks, {
      weather,
      health,
    }),
  };
}
