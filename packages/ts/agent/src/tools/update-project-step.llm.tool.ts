import { z } from "zod";
import type { UpdateProjectStepRequest } from "@pendi/types";

import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";
import { localDay } from "../clock.js";

/**
 * Mirrors the step editor + the timeline's per-step hands 1:1
 * (docs/PROJECTS.md): frame fields, status, and the user's scheduling word —
 * notBefore (SNET), per-day minute pins (dayBudgets), and break periods.
 * dayBudgets MERGES per date (the form's semantics: a date you don't mention
 * keeps its pin; a null value unpins that one date); breaks REPLACE the list.
 */
const Input = z.object({
  projectId: z.string().min(1),
  stepId: z.string().min(1),
  patch: z
    .object({
      title: z.string().min(1).max(160),
      note: z.string().max(500).nullable(),
      estimateMin: z.number().int().min(5).max(4800).nullable(),
      optimisticMin: z.number().int().min(5).max(4800).nullable(),
      pessimisticMin: z.number().int().min(5).max(9600).nullable(),
      dependsOn: z.array(z.string()).max(20),
      targetDate: z.string().regex(DATE).nullable(),
      notBefore: z.string().regex(DATE).nullable(),
      dayBudgets: z
        .record(
          z.string().regex(DATE),
          z.number().int().min(0).max(1440).nullable(),
        )
        .nullable(),
      breaks: z
        .array(
          z.object({
            from: z.string().regex(DATE),
            to: z.string().regex(DATE),
          }),
        )
        .max(50)
        .nullable(),
      appeal: z.enum(["dread", "neutral", "love"]).nullable(),
      requiredSkill: z.string().max(40).nullable(),
      status: z.enum(["todo", "in-progress", "done"]),
    })
    .partial(),
  confirm: z.boolean().optional(),
});

export const updateProjectStepTool: LlmTool = {
  declaration: {
    name: "update_project_step",
    description:
      "Edit an EXISTING project step (ids from list_projects). Frame: title, note, PERT estimates (estimateMin/optimisticMin/pessimisticMin; null re-synthesizes), dependsOn, targetDate, appeal, requiredSkill, status ('done' finishes it, 'todo' reopens a mistaken done). Scheduling hands, exactly what the timeline's gestures write: notBefore = start no earlier than this date; dayBudgets = per-day minute PINS ('exactly N minutes on THIS date' — verbatim, a pin beats the daily budget and the estimate; 0 = a rest day; a null value unpins that one date; dates you don't mention keep their pins; dayBudgets: null clears them all); breaks = declared pause periods [{from,to}] that get literally ZERO minutes ('I'm away from this next week') — the array REPLACES the step's breaks, so read the current ones from list_projects first, and pass [] or null to end them all. The day plan and the project timeline both reflow automatically after any change.",
    input_schema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        stepId: { type: "string" },
        patch: {
          type: "object",
          properties: {
            title: { type: "string" },
            note: { type: ["string", "null"] },
            estimateMin: {
              type: ["number", "null"],
              minimum: 5,
              maximum: 4800,
            },
            optimisticMin: {
              type: ["number", "null"],
              minimum: 5,
              maximum: 4800,
            },
            pessimisticMin: {
              type: ["number", "null"],
              minimum: 5,
              maximum: 9600,
            },
            dependsOn: {
              type: "array",
              items: { type: "string" },
              description: "Existing step ids this one waits on (full list).",
            },
            targetDate: {
              type: ["string", "null"],
              description: "YYYY-MM-DD finish target, null clears.",
            },
            notBefore: {
              type: ["string", "null"],
              description: "YYYY-MM-DD start-no-earlier-than, null clears.",
            },
            dayBudgets: {
              type: ["object", "null"],
              description:
                "Per-day minute pins, merged per date: {'2026-07-08': 90} pins 90 min there, 0 = rest day, null value unpins that date, top-level null clears every pin.",
              additionalProperties: { type: ["number", "null"] },
            },
            breaks: {
              type: ["array", "null"],
              description:
                "REPLACES the step's break periods. Inclusive date ranges with zero minutes.",
              items: {
                type: "object",
                properties: {
                  from: { type: "string", description: "YYYY-MM-DD" },
                  to: { type: "string", description: "YYYY-MM-DD" },
                },
                required: ["from", "to"],
              },
            },
            appeal: {
              type: ["string", "null"],
              enum: ["dread", "neutral", "love", null],
              description:
                "Only when the user said how it sits with them; null clears.",
            },
            requiredSkill: { type: ["string", "null"] },
            status: {
              type: "string",
              enum: ["todo", "in-progress", "done"],
            },
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["projectId", "stepId", "patch"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const { dayBudgets: pinPatch, appeal, ...rest } = req.patch;
    const detail = await ctx.projects.detail(ctx.userId, req.projectId);
    const step = detail.steps.find((s) => s.id === req.stepId);
    const stepTitle = req.patch.title ?? step?.title ?? "the step";
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Status", req.patch.status),
      ...row("Target date", req.patch.targetDate),
      ...row("Not before", req.patch.notBefore),
      ...row(
        "Estimate",
        req.patch.estimateMin != null
          ? `${req.patch.estimateMin} min`
          : undefined,
      ),
      ...row(
        "Day pins",
        pinPatch ? String(Object.keys(pinPatch).length) : undefined,
      ),
      ...row(
        "Breaks",
        req.patch.breaks?.length ? String(req.patch.breaks.length) : undefined,
      ),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("project", "update", stepTitle, fields),
        `Update step "${stepTitle}"?`,
      );
    }
    // Per-date pin merge — the form's semantics, so the model can never
    // nuke pins it didn't mention.
    let dayBudgets: Record<string, number> | null | undefined;
    if (pinPatch !== undefined) {
      if (pinPatch === null) {
        dayBudgets = null;
      } else {
        const next: Record<string, number> = { ...(step?.dayBudgets ?? {}) };
        for (const [d, m] of Object.entries(pinPatch)) {
          if (m == null) delete next[d];
          else next[d] = m;
        }
        dayBudgets = Object.keys(next).length ? next : null;
      }
    }
    const patch: UpdateProjectStepRequest = {
      ...rest,
      ...(appeal !== undefined
        ? { appeal: appeal === "neutral" ? null : appeal }
        : {}),
      ...(dayBudgets !== undefined ? { dayBudgets } : {}),
    };
    const updated = await ctx.projects.updateStep(
      ctx.userId,
      req.projectId,
      req.stepId,
      patch,
    );
    const bits = Object.keys(req.patch);
    return {
      result: { ok: true, id: updated.id, status: updated.status },
      summary: `Updated step "${updated.title}" (${bits.join(", ")})`,
      // The mirror recomputes on read; today's plan is the visible one.
      mutatedDate: localDay(ctx),
      card: anchorCard("project", "updated", updated.title, fields, req.stepId),
    };
  },
};
