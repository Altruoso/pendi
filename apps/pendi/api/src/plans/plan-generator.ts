import type {
  GeneratedDayPlan,
  HealthSnapshot,
  OnboardingProfile,
} from '@pendi/types';
import type { PursuitContextEntry } from '@pendi/engine';

/** DI token for the active plan generator. */
export const PLAN_GENERATOR = Symbol('PLAN_GENERATOR');

/** Optional context riding the refinement (compact, prompt-ready views). */
export interface RefineExtras {
  /** Active pursuits with goal distance + pace (docs/GOALS.md). */
  pursuits?: PursuitContextEntry[] | null;
}

/** Token usage from a PAID refinement, reported so the caller can meter it
 *  against the user's rolling budget (the heuristic generator never reports). */
export interface RefineUsage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Refines a deterministically-expanded day. The schedule + energy science is
 * already computed (engine `expandSchedule`); implementations differ only in how
 * the *copy* (intro + per-block recommendations) is written. The optional
 * health snapshot lets the copy acknowledge reality (a short night, a good
 * run) — it never changes the science.
 */
export interface PlanGenerator {
  /** Whether refining costs money ("claude") or is a free no-op ("heuristic"). */
  readonly kind: 'claude' | 'heuristic';
  refine(
    plan: GeneratedDayPlan,
    profile: OnboardingProfile,
    health?: HealthSnapshot,
    extras?: RefineExtras,
    /** Called with the token usage of a paid rewrite so the caller can meter it. */
    onUsage?: (usage: RefineUsage) => void,
  ): Promise<GeneratedDayPlan>;
}

/** Default generator — keeps the engine's own copy, no API key needed. */
export class HeuristicGenerator implements PlanGenerator {
  readonly kind = 'heuristic';
  refine(plan: GeneratedDayPlan): Promise<GeneratedDayPlan> {
    return Promise.resolve(plan);
  }
}
