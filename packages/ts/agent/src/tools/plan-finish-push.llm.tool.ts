import { z } from "zod";
import { DATE, type LlmTool } from "./types";

const Input = z.object({
  pursuitId: z.string().min(1),
  from: z.string().regex(DATE),
  to: z.string().regex(DATE),
  dailyMin: z.number().int().min(30).max(240).optional(),
});

export const planFinishPushTool: LlmTool = {
  declaration: {
    name: "plan_finish_push",
    description:
      "Book entertainment hours across a date range to finish a near-complete pursuit (a temporary schedule layer — everything returns to normal after the end date; some discretionary blocks may pause). ONLY when the user explicitly asks for a push. Eligible when ≤~25% remains. Tell the user the daily minutes, which blocks paused, and that the range ends on `to`.",
    input_schema: {
      type: "object",
      properties: {
        pursuitId: { type: "string" },
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD (≤14 days after from)" },
        dailyMin: {
          type: "integer",
          description: "Optional minutes/day (45–120 honored)",
        },
      },
      required: ["pursuitId", "from", "to"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const res = await ctx.pursuits.planFinishPush(
      ctx.userId,
      req.pursuitId,
      { from: req.from, to: req.to, dailyMin: req.dailyMin },
      "llm",
    );
    const paused = res.pausedUids.length
      ? `; paused: ${res.pausedUids.join(", ")}`
      : "";
    return {
      result: res,
      summary: `Booked ~${res.perDayMin} min/day ${req.from}→${req.to}${paused}`,
      mutatedDate: req.from,
    };
  },
};
