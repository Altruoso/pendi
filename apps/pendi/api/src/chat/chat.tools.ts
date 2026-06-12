/**
 * The chat tool layer — now just the registry façade. The tools themselves
 * live one-per-file in ./tools/*.llm.tool.ts (AI.md: "AI Is a Feature,
 * Never a Gate"): each accepts the structured fields of the manual form it
 * mirrors, so the AI path and the hand path can never drift apart.
 */
import type { HealthSnapshot, OnboardingProfile } from '@pendi/types';
import { PlansService } from '../plans/plans.service';
import { WeatherService } from '../weather/weather.service';
import { ReleaseSyncService } from '../media/release-sync.service';
import { OverrideRepository } from '../plans/plans.repository';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from '../media/media.repository';
import { ReminderRepository, TodoRepository } from '../todos/todos.repository';
import { ProfileRepository } from '../profile/profile.repository';
import { PursuitsService } from '../pursuits/pursuits.service';
import { GameClassifierService } from '../pursuits/game-classifier.service';
import { ExamsService } from '../todos/exams.service';
import { runLlmTool, type ToolOutcome } from './tools';

export { CHAT_TOOLS, type ToolOutcome } from './tools';

/** Executes one tool call, scoped to the user. Throws → reported as tool error. */
export class ChatToolRunner {
  constructor(
    private readonly plans: PlansService,
    private readonly weather: WeatherService,
    private readonly releaseSync: ReleaseSyncService,
    private readonly overrides: OverrideRepository,
    private readonly releases: MediaReleaseRepository,
    private readonly todos: TodoRepository,
    private readonly reminders: ReminderRepository,
    private readonly trackedMedia: TrackedMediaRepository,
    private readonly profiles: ProfileRepository,
    private readonly pursuits: PursuitsService,
    private readonly gameClassifier: GameClassifierService,
    private readonly exams: ExamsService,
  ) {}

  async run(
    userId: string,
    profile: OnboardingProfile,
    name: string,
    input: unknown,
    health?: HealthSnapshot,
  ): Promise<ToolOutcome> {
    return runLlmTool(
      name,
      {
        userId,
        profile,
        health,
        plans: this.plans,
        weather: this.weather,
        releaseSync: this.releaseSync,
        overrides: this.overrides,
        releases: this.releases,
        todos: this.todos,
        reminders: this.reminders,
        trackedMedia: this.trackedMedia,
        profiles: this.profiles,
        pursuits: this.pursuits,
        gameClassifier: this.gameClassifier,
        exams: this.exams,
      },
      input,
    );
  }
}
