import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";

/**
 * Mirrors the step row's log popover + done checkbox 1:1 (docs/PROJECTS.md).
 * Logged minutes and completions recompute the schedule and health on the
 * spot; corrections are negative deltas.
 */
const Input = z
  .object({
    projectId: z.string().min(1),
    stepId: z.string().min(1),
    deltaMin: z.number().optional(),
    note: z.string().max(200).optional(),
    done: z.boolean().optional(),
  })
  .refine((r) => r.deltaMin != null || r.done != null, {
    message: "Log minutes, mark it done, or both.",
  });

export const logProjectStepTool: LlmTool = {
  declaration: {
    name: "log_project_step",
    description:
      "Log time on a project step and/or mark it done (ids from list_projects). Use when the user says they worked on a project ('put two hours into the thesis chapter' -> deltaMin 120; 'finished the outline' -> done true). Corrections are negative deltas. Returns the recomputed schedule so you can relay the honest new finish/health.",
    input_schema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        stepId: { type: "string" },
        deltaMin: {
          type: "number",
          description: "Signed minutes worked (negative corrects).",
        },
        note: { type: "string" },
        done: {
          type: "boolean",
          description: "true completes; false reopens.",
        },
      },
      required: ["projectId", "stepId"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const detail = await ctx.projects.logStep(
      ctx.userId,
      req.projectId,
      req.stepId,
      { deltaMin: req.deltaMin, note: req.note, done: req.done },
      "llm",
    );
    const step = detail.steps.find((s) => s.id === req.stepId);
    return {
      result: {
        ok: true,
        step: step
          ? { id: step.id, status: step.status, loggedMin: step.loggedMin }
          : null,
        projectedFinish: detail.schedule.projectedFinish ?? null,
        health: detail.schedule.health,
      },
      summary: req.done
        ? `Marked "${step?.title ?? "the step"}" done`
        : `Logged ${req.deltaMin} min on "${step?.title ?? "the step"}"`,
      // The day mirrors the timeline: logged work reflows today's sessions.
      mutatedDate: todayInTz(),
    };
  },
};
