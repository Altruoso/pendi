import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";
import { previewCard, removedCard, row } from "./cards";
import { sameLabel } from "./life-profile";

const Input = z
  .object({
    pursuitId: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    confirm: z.boolean().optional(),
  })
  .refine((r) => r.pursuitId || r.title, {
    message: "Pass pursuitId or the pursuit's title.",
  });

export const removePursuitTool: LlmTool = {
  declaration: {
    name: "remove_pursuit",
    description:
      "Remove a pursuit for good (Life page → You → Cultivate) — ONLY when the user explicitly drops it ('delete that game', 'I'm giving up on the 10k'). To rest one warmly instead, update_pursuit with status 'shelved'. Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true. Find it by pursuitId (from list_pursuits) or its exact title. Exam-prep pursuits are refused here — remove_exam_plan owns those (it also clears the standing practice blocks and reminders).",
    input_schema: {
      type: "object",
      properties: {
        pursuitId: { type: "string" },
        title: {
          type: "string",
          description: "The pursuit's title, when the id isn't known.",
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
    const pursuits = await ctx.pursuits.list(ctx.userId);
    const hits = req.pursuitId
      ? pursuits.filter((p) => p.id === req.pursuitId)
      : pursuits.filter((p) => sameLabel(p.title, req.title ?? ""));
    if (hits.length > 1) {
      return {
        result: {
          ok: false,
          status: "ambiguous",
          matches: hits.map((p) => ({ id: p.id, title: p.title })),
        },
        summary: `${hits.length} pursuits match "${req.title}" — ask which one`,
      };
    }
    const pursuit = hits[0];
    if (!pursuit) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: req.pursuitId
          ? `No pursuit with id ${req.pursuitId}`
          : `No pursuit named "${req.title}"`,
      };
    }
    if (pursuit.exam) {
      // remove_exam_plan owns the whole cleanup (plan + pursuit + standing
      // blocks + reminders); deleting just the pursuit would strand the plan.
      const plan = (await ctx.exams.list(ctx.userId)).find(
        (p) => p.pursuitId === pursuit.id,
      );
      return {
        result: {
          ok: false,
          reason: "exam-linked",
          ...(plan ? { examPlanId: plan.id, examLabel: plan.label } : {}),
        },
        summary: `"${pursuit.title}" is exam prep — remove_exam_plan handles it`,
      };
    }
    const { current, total, unit } = pursuit.progress;
    const progress =
      total != null ? `${current}/${total} ${unit}` : `${current} ${unit}`;
    if (!req.confirm) {
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: {
            id: pursuit.id,
            title: pursuit.title,
            kind: pursuit.kind,
            progress,
          },
        },
        summary: `Awaiting confirmation to remove "${pursuit.title}"`,
        card: previewCard("pursuit", "remove", pursuit.title, [
          ...row("Kind", pursuit.kind),
          ...row("Progress", progress),
        ]),
      };
    }
    await ctx.pursuits.remove(ctx.userId, pursuit.id);
    return {
      result: { ok: true, id: pursuit.id, title: pursuit.title },
      summary: `Removed pursuit "${pursuit.title}"`,
      // Suggested sessions (and any finish-push blocks) leave today with it.
      mutatedDate: todayInTz(),
      card: removedCard("pursuit", pursuit.title),
    };
  },
};
