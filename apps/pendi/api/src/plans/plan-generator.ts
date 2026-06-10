import type { GeneratedDayPlan, OnboardingProfile } from '@pendi/types';

/** DI token for the active plan generator. */
export const PLAN_GENERATOR = Symbol('PLAN_GENERATOR');

/**
 * Refines a deterministically-expanded day. The schedule + energy science is
 * already computed (engine `expandSchedule`); implementations differ only in how
 * the *copy* (intro + per-block recommendations) is written.
 */
export interface PlanGenerator {
  refine(
    plan: GeneratedDayPlan,
    profile: OnboardingProfile,
  ): Promise<GeneratedDayPlan>;
}

/** Default generator — keeps the engine's own copy, no API key needed. */
export class HeuristicGenerator implements PlanGenerator {
  refine(plan: GeneratedDayPlan): Promise<GeneratedDayPlan> {
    return Promise.resolve(plan);
  }
}
