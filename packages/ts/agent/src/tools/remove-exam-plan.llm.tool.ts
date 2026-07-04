import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";
import { previewCard, removedCard, row } from "./cards";
import { sameLabel } from "./life-profile";

const Input = z
  .object({
    examPlanId: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
    confirm: z.boolean().optional(),
  })
  .refine((r) => r.examPlanId || r.label, {
    message: "Pass examPlanId or the plan's label.",
  });

export const removeExamPlanTool: LlmTool = {
  declaration: {
    name: "remove_exam_plan",
    description:
      "Remove an exam/deadline prep plan (Life page → You → Cultivate → Exams & big deadlines) — its obligation pursuit, standing practice/coaching blocks, and exam reminders all go with it. ONLY when the user explicitly says the exam is off ('I'm not sitting the CAT after all', 'drop my AWS prep'). Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true. Find it by label, or examPlanId if known. A moved date or new cadence is update_exam_plan's job, not a removal.",
    input_schema: {
      type: "object",
      properties: {
        examPlanId: { type: "string" },
        label: {
          type: "string",
          description: "The plan's name, when the id isn't known.",
        },
        confirm: {
          type: "boolean",
          description:
            "true ONLY after the user's explicit yes in this conversation. Omit to preview the target without deleting.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const plans = await ctx.exams.list(ctx.userId);
    const hits = req.examPlanId
      ? plans.filter((p) => p.id === req.examPlanId)
      : plans.filter((p) => sameLabel(p.label, req.label ?? ""));
    if (hits.length > 1) {
      return {
        result: {
          ok: false,
          status: "ambiguous",
          matches: hits.map((p) => ({ id: p.id, label: p.label })),
        },
        summary: `${hits.length} exam plans match "${req.label}" — ask which one`,
      };
    }
    const plan = hits[0];
    if (!plan) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: req.examPlanId
          ? `No exam plan with id ${req.examPlanId}`
          : `No exam plan named "${req.label}"`,
      };
    }
    if (!req.confirm) {
      const note =
        "Removing this plan also removes its standing practice blocks and exam reminders — restate that to the user before confirming.";
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: {
            id: plan.id,
            label: plan.label,
            examDate: plan.examDate ?? null,
          },
          note,
        },
        summary: `Awaiting confirmation to remove the "${plan.label}" prep plan`,
        card: previewCard("exam", "remove", plan.label, [
          ...row("Exam date", plan.examDate ?? undefined),
          ...row("Note", note),
        ]),
      };
    }
    await ctx.exams.remove(ctx.userId, plan.id);
    return {
      result: { ok: true, id: plan.id, label: plan.label },
      summary: `Removed the "${plan.label}" prep plan — its practice blocks and reminders went with it`,
      // The plan's standing study/coaching blocks leave the timeline today.
      mutatedDate: todayInTz(),
      card: removedCard("exam", plan.label),
    };
  },
};
