import { z } from "zod";
import { UpdateProjectRequest } from "@pendi/types";
import { todayInTz } from "@pendi/engine";
import { anchorCard, fmtDays, fmtList, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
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
  confirm: z.boolean().optional(),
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
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["projectId", "patch"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const detail = await ctx.projects.detail(ctx.userId, req.projectId);
    // The project's frame after the patch — the preview and the committed card
    // read the same rows, so "what I'll do" and "what I did" never drift.
    const next = { ...detail.project, ...req.patch };
    const title = req.patch.title ?? detail.project.title;
    const fields = [
      ...row("Target date", next.targetDate),
      ...row(
        "Pace",
        next.dailyBudgetMin != null
          ? `${next.dailyBudgetMin} min/day`
          : undefined,
      ),
      ...row("Working days", fmtDays(next.workingDays)),
      ...row("Nature", fmtList(next.nature)),
      ...row("Status", next.status),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("project", "update", title, fields),
        `Update "${title}"?`,
      );
    }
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
      card: anchorCard("project", "updated", updated.title, fields, updated.id),
    };
  },
};
