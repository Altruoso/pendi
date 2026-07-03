import { z } from "zod";
import { DATE, type LlmTool } from "./types";

export const getDayPlanTool: LlmTool = {
  declaration: {
    name: "get_day_plan",
    description:
      "Fetch the user's plan for a date (blocks with uid/start/end/kind, conflict notes, day balance). ALWAYS call this before adding, moving, or removing anything on that date — you need the real uids and free gaps, never guess them.",
    input_schema: {
      type: "object",
      properties: { date: { type: "string", description: "YYYY-MM-DD" } },
      required: ["date"],
    },
  },
  async run(ctx, input) {
    const { date } = z.object({ date: z.string().regex(DATE) }).parse(input);
    const plan = await ctx.plans.generateForDate(ctx.userId, date, {
      profile: ctx.profile,
      health: ctx.health,
    });
    return {
      result: {
        date,
        balance: plan.balance,
        conflictNotes: plan.conflictNotes,
        blocks: plan.blocks.map((b) => ({
          uid: b.uid,
          title: b.title,
          start: b.start.slice(11, 16),
          end: b.end.slice(11, 16),
          kind: b.kind,
          recurring: b.recurring,
          // Honesty riders: a reserved-but-waiting project session names what
          // it waits on (never tell the user to start it); outcome shows
          // done/skipped marks so nothing gets re-marked or double-booked.
          ...(b.blockedBy ? { blockedBy: b.blockedBy } : {}),
          ...(b.outcome ? { outcome: b.outcome } : {}),
        })),
      },
      summary: `Read the plan for ${date}`,
    };
  },
};
