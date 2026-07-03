import { z } from "zod";
import type { LlmTool } from "./types";

/**
 * Read tool: the user's projects with their steps and computed schedules —
 * the ids every other project tool needs. Mirrors the Projects page's read.
 */
const Input = z.object({
  projectId: z.string().optional(),
});

export const listProjectsTool: LlmTool = {
  declaration: {
    name: "list_projects",
    description:
      "List the user's projects (multi-step, deadline-driven work — docs/PROJECTS.md) with health, remaining effort, and projected finish. Pass projectId to get ONE project's full detail: every step with its id, status, dependencies, blocked state, and the computed schedule (projected finish, P50/P85 range, buffer). Call this BEFORE add_project_steps / log_project_step / update_project to get real ids. Projects are distinct from pursuits (single-goal leisure) and todos (one-off tasks).",
    input_schema: {
      type: "object",
      properties: {
        projectId: {
          type: "string",
          description: "Get one project's full step-level detail.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    if (req.projectId) {
      const d = await ctx.projects.detail(ctx.userId, req.projectId);
      const planFor = new Map(d.schedule.steps.map((p) => [p.stepId, p]));
      return {
        result: {
          project: {
            id: d.project.id,
            title: d.project.title,
            targetDate: d.project.targetDate,
            status: d.project.status,
            dailyBudgetMin: d.project.dailyBudgetMin,
          },
          steps: d.steps.map((s) => ({
            id: s.id,
            title: s.title,
            status: s.status,
            estimateMin: s.estimateMin,
            loggedMin: s.loggedMin,
            dependsOn: s.dependsOn,
            targetDate: s.targetDate,
            appeal: s.appeal,
            // The user's scheduling hand — read these BEFORE writing pins or
            // breaks via update_project_step (breaks REPLACE; pins merge).
            ...(s.notBefore ? { notBefore: s.notBefore } : {}),
            ...(s.dayBudgets && Object.keys(s.dayBudgets).length
              ? { dayBudgets: s.dayBudgets }
              : {}),
            ...(s.breaks?.length ? { breaks: s.breaks } : {}),
            // The computed word: waiting on unfinished dependencies today,
            // and where the ideal timeline lands this step.
            blocked: planFor.get(s.id)?.blocked ?? false,
            plannedStart: planFor.get(s.id)?.plannedStart,
            plannedFinish: planFor.get(s.id)?.plannedFinish,
          })),
          schedule: {
            projectedFinish: d.schedule.projectedFinish,
            finishP50: d.schedule.finishP50,
            finishP85: d.schedule.finishP85,
            health: d.schedule.health,
            bufferConsumedPct: d.schedule.bufferConsumedPct,
            notes: d.schedule.notes,
          },
        },
        summary: `Looked at "${d.project.title}"`,
      };
    }
    const items = await ctx.projects.list(ctx.userId);
    return {
      result: {
        projects: items.map((li) => ({
          id: li.project.id,
          title: li.project.title,
          status: li.project.status,
          targetDate: li.project.targetDate,
          health: li.health,
          stepsDone: li.stepsDone,
          stepsTotal: li.stepsTotal,
          remainingMin: li.remainingMin,
          projectedFinish: li.projectedFinish,
        })),
      },
      summary: `Listed ${items.length} project${items.length === 1 ? "" : "s"}`,
    };
  },
};
