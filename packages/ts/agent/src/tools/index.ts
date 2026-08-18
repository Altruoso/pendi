/**
 * The LLM tool registry — one tool per *.llm.tool.ts (AI.md: "AI Is a
 * Feature, Never a Gate"): each accepts the structured fields of the manual
 * form it mirrors. Order is stable (prompt-cache friendly); new tools go
 * at the end.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { LlmTool, ToolCtx, ToolOutcome } from "./types";
import { getDayPlanTool } from "./get-day-plan.llm.tool";
import { getWeatherTool } from "./get-weather.llm.tool";
import { listUpcomingReleasesTool } from "./list-upcoming-releases.llm.tool";
import { addEventTool } from "./add-event.llm.tool";
import { moveBlockTool } from "./move-block.llm.tool";
import { removeBlockForDayTool } from "./remove-block-for-day.llm.tool";
import { restoreBlockForDayTool } from "./restore-block-for-day.llm.tool";
import { setBlockOutcomeTool } from "./set-block-outcome.llm.tool";
import { updateRecurringBlockTool } from "./update-recurring-block.llm.tool";
import { setWakeTimeTool } from "./set-wake-time.llm.tool";
import { clearWakeTimeTool } from "./clear-wake-time.llm.tool";
import { getWatchBacklogTool } from "./get-watch-backlog.llm.tool";
import { removeRecurringBlockTool } from "./remove-recurring-block.llm.tool";
import { createTodoTool } from "./create-todo.llm.tool";
import { createReminderTool } from "./create-reminder.llm.tool";
import { trackMediaTool } from "./track-media.llm.tool";
import { recommendFeedsTool } from "./recommend-feeds.llm.tool";
import { listPursuitsTool } from "./list-pursuits.llm.tool";
import { createPursuitTool } from "./create-pursuit.llm.tool";
import { logPursuitProgressTool } from "./log-pursuit-progress.llm.tool";
import { planFinishPushTool } from "./plan-finish-push.llm.tool";
import { cancelFinishPushTool } from "./cancel-finish-push.llm.tool";
import { setQuotasTool } from "./set-quotas.llm.tool";
import { logCycleActualsTool } from "./log-cycle-actuals.llm.tool";
import { classifyGameAmenityTool } from "./classify-game-amenity.llm.tool";
import { planExamPrepTool } from "./plan-exam-prep.llm.tool";
import { trackRhythmTool } from "./track-rhythm.llm.tool";
import { reclassifyBlockTool } from "./reclassify-block.llm.tool";
import { setFocusStyleTool } from "./set-focus-style.llm.tool";
import { breakDownTaskTool } from "./break-down-task.llm.tool";
import { listProjectsTool } from "./list-projects.llm.tool";
import { createProjectTool } from "./create-project.llm.tool";
import { addProjectStepsTool } from "./add-project-steps.llm.tool";
import { logProjectStepTool } from "./log-project-step.llm.tool";
import { updateProjectTool } from "./update-project.llm.tool";
import { setTaskAppealTool } from "./set-task-appeal.llm.tool";
import { updateProjectStepTool } from "./update-project-step.llm.tool";
import { upsertCommitmentTool } from "./upsert-commitment.llm.tool";
import { removeCommitmentTool } from "./remove-commitment.llm.tool";
import { upsertAmenityTool } from "./upsert-amenity.llm.tool";
import { removeAmenityTool } from "./remove-amenity.llm.tool";
import { upsertPracticeTool } from "./upsert-practice.llm.tool";
import { removePracticeTool } from "./remove-practice.llm.tool";
import { updateTodoTool } from "./update-todo.llm.tool";
import { updatePursuitTool } from "./update-pursuit.llm.tool";
import { updateExamPlanTool } from "./update-exam-plan.llm.tool";
import { searchMediaTool } from "./search-media.llm.tool";
import { removePursuitTool } from "./remove-pursuit.llm.tool";
import { removeExamPlanTool } from "./remove-exam-plan.llm.tool";
import { untrackMediaTool } from "./untrack-media.llm.tool";
import { removeRhythmTool } from "./remove-rhythm.llm.tool";
import { removeTodoTool } from "./remove-todo.llm.tool";
import { updateUnderstandingTool } from "./update-understanding.llm.tool";
import { setAboutYouTool } from "./set-about-you.llm.tool";
import { setBreaksTool } from "./set-breaks.llm.tool";
import { markWatchedTool } from "./mark-watched.llm.tool";
import { logTrackerTool } from "./log-tracker.llm.tool";
import { startFocusTool } from "./start-focus.llm.tool";
import { stopFocusTool } from "./stop-focus.llm.tool";
import { getMutualAvailabilityTool } from "./get-mutual-availability.llm.tool";

export type { LlmTool, ToolCtx, ToolOutcome } from "./types";

export const LLM_TOOLS: LlmTool[] = [
  getDayPlanTool,
  getWeatherTool,
  listUpcomingReleasesTool,
  addEventTool,
  moveBlockTool,
  removeBlockForDayTool,
  restoreBlockForDayTool,
  setBlockOutcomeTool,
  updateRecurringBlockTool,
  setWakeTimeTool,
  clearWakeTimeTool,
  getWatchBacklogTool,
  removeRecurringBlockTool,
  createTodoTool,
  createReminderTool,
  trackMediaTool,
  recommendFeedsTool,
  listPursuitsTool,
  createPursuitTool,
  logPursuitProgressTool,
  planFinishPushTool,
  cancelFinishPushTool,
  setQuotasTool,
  logCycleActualsTool,
  classifyGameAmenityTool,
  planExamPrepTool,
  trackRhythmTool,
  reclassifyBlockTool,
  setFocusStyleTool,
  breakDownTaskTool,
  listProjectsTool,
  createProjectTool,
  addProjectStepsTool,
  logProjectStepTool,
  updateProjectTool,
  setTaskAppealTool,
  updateProjectStepTool,
  upsertCommitmentTool,
  removeCommitmentTool,
  upsertAmenityTool,
  removeAmenityTool,
  upsertPracticeTool,
  removePracticeTool,
  updateTodoTool,
  updatePursuitTool,
  updateExamPlanTool,
  searchMediaTool,
  removePursuitTool,
  removeExamPlanTool,
  untrackMediaTool,
  removeRhythmTool,
  removeTodoTool,
  // Profile / "You" surface — Pendi's read-on-you plus day-shaping fills.
  updateUnderstandingTool,
  setAboutYouTool,
  setBreaksTool,
  markWatchedTool,
  // Trackers, the live timer, and mutual free time — the capabilities a chat
  // platform reaches through a bot, each one a door onto something the app
  // already does by hand. `get_mutual_availability` carries no `confirm`
  // because it writes nothing, which is also what keeps it out of
  // COMMITTABLE_TOOLS below.
  logTrackerTool,
  startFocusTool,
  stopFocusTool,
  getMutualAvailabilityTool,
];

export const CHAT_TOOLS: Anthropic.Tool[] = LLM_TOOLS.map((t) => t.declaration);

/**
 * Tools whose per-card Confirm may re-run via `POST /chat/commit`: exactly the
 * mutating tools that gate their write behind a `confirm`/`apply` input (i.e.
 * the ones that emit a pre-commit preview). Derived statically from the
 * declarations, so it never drifts as tools are added — and it EXCLUDES the
 * read/LLM/external tools (search_media, get_weather, classify_game_amenity …),
 * closing the "commit endpoint invokes any tool" abuse vector.
 */
export const COMMITTABLE_TOOLS: ReadonlySet<string> = new Set(
  LLM_TOOLS.filter((t) => {
    const props =
      (t.declaration.input_schema as { properties?: Record<string, unknown> })
        .properties ?? {};
    return "confirm" in props || "apply" in props;
  }).map((t) => t.declaration.name),
);

const byName = new Map(LLM_TOOLS.map((t) => [t.declaration.name, t]));

export async function runLlmTool(
  name: string,
  ctx: ToolCtx,
  input: unknown,
): Promise<ToolOutcome> {
  const tool = byName.get(name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  return tool.run(ctx, input);
}
