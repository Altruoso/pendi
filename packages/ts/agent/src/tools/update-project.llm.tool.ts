import { z } from "zod";
import { UpdateProjectRequest } from "@pendi/types";
import { todayInTz } from "@pendi/engine";
import { anchorCard, fmtDays, fmtList, previewCard, row } from "./cards";
import { needsConfirmation, needsFields } from "./life-profile";
import { pairingLabel, resolvePairing } from "./project-block";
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
      "Update a project's frame (ids from list_projects): title, description, targetDate (null clears it), dailyBudgetMin (the 'x minutes a day' pace), workingDays, nature tags, `commitment` (pair it to their job/school/class, null to unpair it back to free time), or status ('shelved' to let it rest, 'active' to pick it back up, 'done' to close it). When a project reads behind, offer the honest levers plainly — more time per day, a later date, lighter scope, or per-day pins/breaks on a step (update_project_step) — and apply the one they choose; never silently change a deadline.",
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
            linkedGoalLabel: {
              type: ["string", "null"],
              description:
                "The recurring goal this project is a kind of, by EXACT label from the context's profile.goals; null unlinks. Its sessions then prefer to sit inside the time already kept for that. ONLY on the user's word: never infer it, because changing this MOVES their work to a different part of the day.",
            },
            nature: {
              type: "array",
              items: {
                type: "string",
                enum: ["personal", "social", "obligation", "leisure"],
              },
            },
            commitment: {
              type: ["object", "null"],
              description:
                "The commitment this project is part of, or null to UNPAIR it (sessions go back to free time). Only on the user's word; omit to leave the pairing alone.",
              properties: {
                id: {
                  type: "string",
                  description:
                    "Id of one of the user's own commitments, from the context's profile.commitments.",
                },
                timing: {
                  type: "string",
                  enum: ["during", "around"],
                  description:
                    "Only when the user said WHERE the work happens: 'during' = inside the commitment's own hours, 'around' = its calendar and context but sessions in free time. Omit and the engine picks the honest default for that commitment's type.",
                },
              },
              required: ["id"],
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
    // Resolve whatever pairing the project ends up with, so the row names the
    // commitment and says where sessions land. A FRESH pairing that resolves to
    // nothing is a wrong id: ask instead of writing it. A STORED one that no
    // longer resolves just reads unpaired, matching how the engine degrades a
    // project whose commitment was deleted out from under it.
    const pairing = next.commitment
      ? await resolvePairing(ctx, next.commitment)
      : undefined;
    if (req.patch.commitment && !pairing) {
      return needsFields("project", title, ["commitment"], []);
    }
    const fields = [
      // An explicit unpair has to READ as one; an untouched pairing keeps its row.
      ...row(
        "Part of",
        req.patch.commitment === null ? "Not paired" : pairingLabel(pairing),
      ),
      // Shown for the same reason the create card shows it: confirming is the
      // only gate on this field, and it decides WHERE in the day the work
      // happens. A value the user never sees is a value they cannot refuse.
      // An explicit unlink has to read as one, like the unpair above.
      ...row(
        "A kind of",
        req.patch.linkedGoalLabel === null
          ? "Nothing in particular"
          : next.linkedGoalLabel,
      ),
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
