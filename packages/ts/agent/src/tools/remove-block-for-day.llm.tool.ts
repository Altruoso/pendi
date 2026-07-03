import { z } from "zod";
import { DATE, type LlmTool } from "./types";
import { pinProjectDay, projectStepOfUid } from "./project-block";

const Input = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
});

export const removeBlockForDayTool: LlmTool = {
  declaration: {
    name: "remove_block_for_day",
    description:
      "Remove a block from ONE date (skip today's gym, drop a suggestion). Recurring blocks are excluded just for that day; one-off events are deleted; a project session (uid 'project-…') gets a REST DAY — the date is pinned to 0 minutes so the project timeline reflows around it, no guilt attached. For something the user MEANT to do but didn't, prefer set_block_outcome('fail') — it keeps the honest record visible.",
    input_schema: {
      type: "object",
      properties: { date: { type: "string" }, uid: { type: "string" } },
      required: ["date", "uid"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    // A placed project session: "not this day" is a message to the timeline
    // too — the exclude hides the block (ALWAYS an exclude: a placed session
    // has no add row to delete, and deleting a legacy one just resurrects
    // it), the 0-pin tells the fill so the effort reflows to other days.
    if (req.uid.startsWith("project-")) {
      await ctx.plans.applyOverride(
        ctx.userId,
        { date: req.date, uid: req.uid, op: "exclude" },
        "llm",
      );
      const ref = await projectStepOfUid(ctx, req.uid);
      if (ref) {
        // Best-effort: the exclude already hides the day either way.
        await pinProjectDay(ctx, ref, req.date, 0).catch(() => undefined);
      }
      return {
        result: { ok: true },
        summary: `Made ${req.date} a rest day for that step — the timeline reflows`,
        mutatedDate: req.date,
      };
    }
    const overrides = await ctx.overrides.byDate(ctx.userId, req.date);
    const isAdd = overrides.some((o) => o.uid === req.uid && o.op === "add");
    if (isAdd) {
      await ctx.plans.removeOverride(ctx.userId, req.date, req.uid);
    } else {
      await ctx.plans.applyOverride(
        ctx.userId,
        { date: req.date, uid: req.uid, op: "exclude" },
        "llm",
      );
    }
    return {
      result: { ok: true },
      summary: `Removed ${req.uid} from ${req.date}`,
      mutatedDate: req.date,
    };
  },
};
