import { z } from "zod";

import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";
import { localDay } from "../clock.js";

/**
 * Mirrors the step editor 1:1 (docs/PROJECTS.md): batch-add steps to an
 * existing project. Dependencies reference existing step ids (from
 * list_projects) or earlier positions in this batch (dependsOnIndex).
 */
const Step = z.object({
  title: z.string().min(1).max(160),
  note: z.string().max(500).optional(),
  estimateMin: z.number().int().min(5).max(4800).optional(),
  optimisticMin: z.number().int().min(5).max(4800).optional(),
  pessimisticMin: z.number().int().min(5).max(9600).optional(),
  targetDate: z.string().regex(DATE).optional(),
  notBefore: z.string().regex(DATE).optional(),
  requiredSkill: z.string().max(40).optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
  dependsOn: z.array(z.string()).max(20).default([]),
  dependsOnIndex: z.array(z.number().int().min(0)).max(20).default([]),
});
const Input = z.object({
  projectId: z.string().min(1),
  steps: z.array(Step).min(1).max(30),
  confirm: z.boolean().optional(),
});

export const addProjectStepsTool: LlmTool = {
  declaration: {
    name: "add_project_steps",
    description:
      "Add steps to an EXISTING project (call list_projects first for the projectId and existing step ids). Same decomposition rules as create_project: concrete deliverables ~15 min to ~4 h each, likely effort in estimateMin, honest wider pessimistic leg when unsure, dependencies only for real blockers. dependsOn takes EXISTING step ids; dependsOnIndex takes earlier positions within THIS batch. Steps land as editable fields; the user's edit wins.",
    input_schema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              note: { type: "string" },
              estimateMin: { type: "number", minimum: 5, maximum: 4800 },
              optimisticMin: { type: "number", minimum: 5, maximum: 4800 },
              pessimisticMin: { type: "number", minimum: 5, maximum: 9600 },
              targetDate: { type: "string", description: "YYYY-MM-DD" },
              notBefore: {
                type: "string",
                description:
                  "YYYY-MM-DD start-no-earlier-than, only when the user named one.",
              },
              requiredSkill: {
                type: "string",
                description:
                  "Group projects: skill tag this step wants ('design', 'code'…).",
              },
              appeal: {
                type: "string",
                enum: ["dread", "love"],
                description:
                  "Only when the user said how a step sits with them ('I hate the paperwork part' -> dread). Dread widens its honest risk leg; love marks it absorbing.",
              },
              dependsOn: {
                type: "array",
                items: { type: "string" },
                description: "Existing step ids this one waits on.",
              },
              dependsOnIndex: {
                type: "array",
                items: { type: "number" },
                description: "Earlier positions in THIS batch it waits on.",
              },
            },
            required: ["title"],
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["projectId", "steps"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const detail = await ctx.projects.detail(ctx.userId, req.projectId);
    const stepWord = `${req.steps.length} step${req.steps.length === 1 ? "" : "s"}`;
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Adding", stepWord),
      ...row("First", req.steps[0]?.title),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("project", "update", detail.project.title, fields),
        `Add ${stepWord} to "${detail.project.title}"?`,
      );
    }
    const created: { id: string; title: string }[] = [];
    for (const s of req.steps) {
      const batchDeps = s.dependsOnIndex
        .filter((i) => i < created.length)
        .map((i) => created[i].id);
      const step = await ctx.projects.addStep(ctx.userId, req.projectId, {
        title: s.title,
        note: s.note,
        estimateMin: s.estimateMin,
        optimisticMin: s.optimisticMin,
        pessimisticMin: s.pessimisticMin,
        targetDate: s.targetDate,
        notBefore: s.notBefore,
        requiredSkill: s.requiredSkill,
        appeal: s.appeal === "neutral" ? undefined : s.appeal,
        dependsOn: [...new Set([...s.dependsOn, ...batchDeps])],
      });
      created.push({ id: step.id, title: step.title });
    }
    return {
      result: { ok: true, steps: created },
      summary: `Added ${created.length} step${created.length === 1 ? "" : "s"} to the project`,
      mutatedDate: localDay(ctx),
      card: anchorCard(
        "project",
        "updated",
        detail.project.title,
        [
          ...row(
            "Added",
            `${created.length} step${created.length === 1 ? "" : "s"}`,
          ),
          ...row("First", created[0]?.title),
        ],
        req.projectId,
      ),
    };
  },
};
