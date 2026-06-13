import { z } from "zod";
import { CLOCK, DATE, type LlmTool } from "./types";

const Input = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720).optional(),
});

export const moveBlockTool: LlmTool = {
  declaration: {
    name: "move_block",
    description:
      "Move (and optionally resize) one block on ONE date — e.g. push wind-down after a late class, shift reading to 21:00. Use the uid from get_day_plan. This changes that day only; for every-day changes use update_recurring_block.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string" },
        uid: { type: "string" },
        startLocal: { type: "string", description: "HH:MM 24h" },
        durationMin: { type: "integer", description: "Optional new duration" },
      },
      required: ["date", "uid", "startLocal"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const overrides = await ctx.overrides.byDate(ctx.userId, req.date);
    const existingAdd = overrides.find(
      (o) => o.uid === req.uid && o.op === "add",
    );
    const patch = {
      ...(existingAdd?.patch ?? {}),
      startLocal: req.startLocal,
      ...(req.durationMin ? { durationMin: req.durationMin } : {}),
    };
    await ctx.plans.applyOverride(
      ctx.userId,
      {
        date: req.date,
        uid: req.uid,
        op: existingAdd ? "add" : "modify",
        patch,
      },
      "llm",
    );
    return {
      result: { ok: true },
      summary: `Moved ${req.uid} to ${req.startLocal} on ${req.date}`,
      mutatedDate: req.date,
    };
  },
};
