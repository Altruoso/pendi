import { generateDayPlan } from '@pendi/engine';
import type {
  GenerateDayPlanRequest,
  GeneratedDayPlan,
  WeatherSummary,
} from '@pendi/types';

/** DI token for the active plan generator. */
export const PLAN_GENERATOR = Symbol('PLAN_GENERATOR');

/**
 * Turns a profile + date into a generated day. The deterministic science lives
 * in @pendi/engine; implementations differ only in how the *copy* is written.
 */
export interface PlanGenerator {
  generate(
    req: GenerateDayPlanRequest,
    weather?: WeatherSummary,
  ): Promise<GeneratedDayPlan>;
}

/** Default generator — pure @pendi/engine, no API key needed. */
export class HeuristicGenerator implements PlanGenerator {
  generate(
    req: GenerateDayPlanRequest,
    weather?: WeatherSummary,
  ): Promise<GeneratedDayPlan> {
    return Promise.resolve(
      generateDayPlan(req.profile, req.date, weather, req.history),
    );
  }
}
