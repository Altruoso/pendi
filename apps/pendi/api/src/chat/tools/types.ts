import type Anthropic from '@anthropic-ai/sdk';
import type { HealthSnapshot, OnboardingProfile } from '@pendi/types';
import type { PlansService } from '../../plans/plans.service';
import type { WeatherService } from '../../weather/weather.service';
import type { ReleaseSyncService } from '../../media/release-sync.service';
import type { OverrideRepository } from '../../plans/plans.repository';
import type {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from '../../media/media.repository';
import type {
  ReminderRepository,
  TodoRepository,
} from '../../todos/todos.repository';
import type { ProfileRepository } from '../../profile/profile.repository';
import type { PursuitsService } from '../../pursuits/pursuits.service';
import type { GameClassifierService } from '../../pursuits/game-classifier.service';
import type { ExamsService } from '../../todos/exams.service';

/**
 * One LLM tool per *.llm.tool.ts file (AI.md: "AI Is a Feature, Never a
 * Gate"). Every tool performs an operation the user could do by hand through
 * a form — it accepts the same structured fields the form submits, so the
 * two doors can never drift apart. A tool with no manual equivalent is a
 * bug: build the form first.
 */
export interface ToolCtx {
  userId: string;
  profile: OnboardingProfile;
  health?: HealthSnapshot;
  plans: PlansService;
  weather: WeatherService;
  releaseSync: ReleaseSyncService;
  overrides: OverrideRepository;
  releases: MediaReleaseRepository;
  todos: TodoRepository;
  reminders: ReminderRepository;
  trackedMedia: TrackedMediaRepository;
  profiles: ProfileRepository;
  pursuits: PursuitsService;
  gameClassifier: GameClassifierService;
  exams: ExamsService;
}

/** What a tool run hands back to the loop + the UI chips. */
export interface ToolOutcome {
  /** JSON-able result for the model. */
  result: unknown;
  /** One human line for the chat's activity chip. */
  summary: string;
  /** Date whose plan changed (drives the `plan_updated` event). */
  mutatedDate?: string;
}

export interface LlmTool {
  declaration: Anthropic.Tool;
  run(ctx: ToolCtx, input: unknown): Promise<ToolOutcome>;
}

export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
