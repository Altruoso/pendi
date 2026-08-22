import type {
  GeneratedDayPlan,
  HealthSnapshot,
  OnboardingProfile,
} from '@pendi/types';
import type { PursuitContextEntry } from '@pendi/engine';

/** DI token for the active plan generator. */
export const PLAN_GENERATOR = Symbol('PLAN_GENERATOR');

/** Compact, prompt-ready views riding the refinement. */
export interface RefineExtras {
  pursuits?: PursuitContextEntry[] | null;
}

/** Reported by a PAID refinement only, so the caller can meter it against the
 *  user's rolling budget. */
export interface RefineUsage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Refines a deterministically-expanded day. The schedule and energy science are
 * already computed, and an implementation differs only in how the COPY is
 * written — the health snapshot lets that copy acknowledge a short night, and
 * never changes the science.
 */
export interface PlanGenerator {
  /** Whether refining costs money. */
  readonly kind: 'claude' | 'heuristic';
  refine(
    plan: GeneratedDayPlan,
    profile: OnboardingProfile,
    health?: HealthSnapshot,
    extras?: RefineExtras,
    onUsage?: (usage: RefineUsage) => void,
  ): Promise<GeneratedDayPlan>;
}

/** The default: keeps the engine's own copy, and needs no API key. */
export class HeuristicGenerator implements PlanGenerator {
  readonly kind = 'heuristic';
  refine(plan: GeneratedDayPlan): Promise<GeneratedDayPlan> {
    return Promise.resolve(plan);
  }
}
