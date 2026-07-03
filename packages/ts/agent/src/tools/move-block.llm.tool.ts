import { z } from "zod";
import { CLOCK, DATE, type LlmTool } from "./types";
import { pinProjectDay, projectStepOfUid } from "./project-block";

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
      "Move (and optionally resize) one block on ONE date — e.g. push wind-down after a late class, shift reading to 21:00. Use the uid from get_day_plan. This changes that day only; for every-day changes to recurring blocks use update_recurring_block. Project sessions (uid 'project-…'): the move holds this day only, and durationMin becomes that date's per-day PIN on the step, so the project timeline shows the same minutes (a day's pin is the duration's truth; without durationMin the planned minutes stand).",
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
    // A placed project session mirrors the day timeline's gestures: new
    // minutes become the step's pin for this date (the gantt learns), the
    // position rides a modify patch the placer honors. Duration is never
    // duplicated into the override — the pin alone owns it.
    const ref = await projectStepOfUid(ctx, req.uid);
    if (ref) {
      if (req.durationMin) {
        await pinProjectDay(ctx, ref, req.date, req.durationMin);
      }
      await ctx.plans.applyOverride(
        ctx.userId,
        {
          date: req.date,
          uid: req.uid,
          op: "modify",
          patch: { startLocal: req.startLocal },
        },
        "llm",
      );
      return {
        result: { ok: true },
        summary: req.durationMin
          ? `Moved the session to ${req.startLocal} and pinned ${req.durationMin} min on ${req.date}`
          : `Moved the session to ${req.startLocal} on ${req.date}`,
        mutatedDate: req.date,
      };
    }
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
