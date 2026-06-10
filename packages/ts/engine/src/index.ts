/**
 * @pendi/engine — the pure day-planning engine. Runs identically on the server
 * (API, for the web client) and on-device (native, offline). No I/O, no secrets.
 * The science is documented in docs/ENERGY_MODEL.md and implemented here 1:1.
 */
import type {
  OnboardingProfile,
  WeatherSummary,
  PlanHistoryEntry,
  GeneratedDayPlan,
  EnergyPoint,
} from "@pendi/types";
import {
  baselineEnergy,
  applyActivityEffects,
  weatherMultiplier,
  SAMPLE_STEP,
} from "./energy-model.js";
import { buildBlocks, buildIntro } from "./recommender.js";
import { chooseInterests } from "./cadence.js";
import { idealEventCount } from "./day-structure.js";

export * from "./energy-model.js";
export * from "./activities.js";
export * from "./cadence.js";
export * from "./recommender.js";
export * from "./day-structure.js";

const clamp = (x: number) => Math.max(0, Math.min(1, x));

function toCurve(values: number[]): EnergyPoint[] {
  return values.map((value, i) => ({ minutes: i * SAMPLE_STEP, value }));
}

/**
 * Generate a full day: greeting, energy curve, and recommendation blocks.
 * The curve is computed deterministically (chronobiology + weather + planned
 * activity effects); recommendations come from the rules. The API may then have
 * Claude rewrite the *copy* over this same curve — the science never changes.
 */
export function generateDayPlan(
  profile: OnboardingProfile,
  date: string,
  weather?: WeatherSummary,
  history: PlanHistoryEntry[] = [],
): GeneratedDayPlan {
  const w = weatherMultiplier(weather);
  const base = baselineEnergy(profile, date).map((v) => clamp(v * w));
  const interests = chooseInterests(profile.interests, date, history, 2);
  const blocks = buildBlocks(profile, date, base, weather, interests);
  const withActivity = applyActivityEffects(base, blocks);
  return {
    date,
    intro: buildIntro(profile),
    weather,
    targetEvents: idealEventCount(profile),
    energyCurve: toCurve(withActivity),
    blocks,
  };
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
