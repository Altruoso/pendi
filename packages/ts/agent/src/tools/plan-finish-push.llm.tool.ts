import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

const Input = z.object({
  pursuitId: z.string().min(1),
  from: z.string().regex(DATE),
  to: z.string().regex(DATE),
  dailyMin: z.number().int().min(30).max(240).optional(),
  confirm: z.boolean().optional(),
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
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["pursuitId", "from", "to"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const target = (await ctx.pursuits.list(ctx.userId)).find(
      (p) => p.id === req.pursuitId,
    );
    if (!target) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No pursuit with id ${req.pursuitId}`,
      };
    }
    const range = `${req.from} → ${req.to}`;
    if (!req.confirm) {
      // Preview from the user's inputs — the server picks the daily pace when
      // dailyMin is unset, so the committed card below shows the real figure.
      return needsConfirmation(
        previewCard("pursuit", "update", target.title, [
          ...row("Range", range),
          ...row(
            "Daily",
            req.dailyMin ? `~${req.dailyMin} min/day` : "Pendi sets the pace",
          ),
        ]),
        `Book a finish push for "${target.title}" over ${range}?`,
      );
    }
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
      card: anchorCard(
        "pursuit",
        "updated",
        target.title,
        [
          ...row("Range", range),
          ...row("Daily", `~${res.perDayMin} min/day`),
          ...row(
            "Paused blocks",
            res.pausedUids.length ? String(res.pausedUids.length) : undefined,
          ),
        ],
        target.id,
      ),
    };
  },
};
