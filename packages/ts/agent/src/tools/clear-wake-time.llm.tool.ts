import { z } from "zod";
import { previewCard, removedCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

export const clearWakeTimeTool: LlmTool = {
  declaration: {
    name: "clear_wake_time",
    description:
      "Remove a previously set one-off wake time for a date (the plan returns to the profile wake). Call when the user cancels the early start ('marathon's off').",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["date"],
    },
  },
  async run(ctx, input) {
    const req = z
      .object({ date: z.string().regex(DATE), confirm: z.boolean().optional() })
      .parse(input);
    const fields = [...row("When", req.date)];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("block", "remove", "Wake time", fields),
        `Clear the one-off wake time on ${req.date}?`,
      );
    }
    await ctx.plans.removeOverride(ctx.userId, req.date, "wake");
    return {
      result: { ok: true },
      summary: `Cleared the one-off wake time on ${req.date}`,
      mutatedDate: req.date,
      card: removedCard("block", "Wake time"),
    };
  },
};
