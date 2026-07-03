import { z } from "zod";
import { UpdateProjectRequest } from "@pendi/types";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";

/**
 * Mirrors the project editor's frame fields 1:1 (docs/PROJECTS.md): deadline,
 * pace, working days, nature, status. The three honest levers when a project
 * runs behind live here: more minutes per day, a later date, or less scope
 * (scope changes go through the step tools).
 */
const Input = z.object({
  projectId: z.string().min(1),
  patch: UpdateProjectRequest,
});

export const updateProjectTool: LlmTool = {
  declaration: {
    name: "update_project",
    description:
      "Update a project's frame (ids from list_projects): title, description, targetDate (null clears it), dailyBudgetMin (the 'x minutes a day' pace), workingDays, nature tags, or status ('shelved' to let it rest, 'active' to pick it back up, 'done' to close it). When a project reads behind, offer the honest levers plainly — more time per day, a later date, lighter scope, or per-day pins/breaks on a step (update_project_step) — and apply the one they choose; never silently change a deadline.",
    input_schema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        patch: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: ["string", "null"] },
            targetDate: {
              type: ["string", "null"],
              description: "YYYY-MM-DD, or null to remove the deadline.",
            },
            dailyBudgetMin: {
              type: ["number", "null"],
              minimum: 15,
              maximum: 480,
            },
            workingDays: {
              type: ["array", "null"],
              items: {
                type: "string",
                enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
              },
            },
            nature: {
              type: "array",
              items: {
                type: "string",
                enum: ["personal", "social", "obligation", "leisure"],
              },
            },
            status: { type: "string", enum: ["active", "done", "shelved"] },
          },
        },
      },
      required: ["projectId", "patch"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const updated = await ctx.projects.update(
      ctx.userId,
      req.projectId,
      req.patch,
    );
    const bits = Object.keys(req.patch);
    return {
      result: { ok: true, id: updated.id, status: updated.status },
      summary: `Updated "${updated.title}" (${bits.join(", ")})`,
      // The day mirrors the timeline: pace/date/status changes reflow today.
      mutatedDate: todayInTz(),
    };
  },
};
