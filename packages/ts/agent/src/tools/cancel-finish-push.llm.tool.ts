import { z } from "zod";

import { previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";
import { localDay } from "../clock.js";

const Input = z.object({
  pursuitId: z.string().min(1),
  confirm: z.boolean().optional(),
});

export const cancelFinishPushTool: LlmTool = {
  declaration: {
    name: "cancel_finish_push",
    description:
      "Cancel a pursuit's active finish push — paused blocks return immediately. Call when the user changes their mind ('cancel the RDR2 push').",
    input_schema: {
      type: "object",
      properties: {
        pursuitId: { type: "string" },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["pursuitId"],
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
    const { current, total, unit } = target.progress;
    const progress =
      total != null ? `${current}/${total} ${unit}` : `${current} ${unit}`;
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("pursuit", "remove", target.title, [
          ...row("Kind", target.kind),
          ...row("Progress", progress),
        ]),
        `Cancel the finish push for "${target.title}"? Paused blocks return.`,
      );
    }
    await ctx.pursuits.cancelFinishPush(ctx.userId, req.pursuitId);
    return {
      result: { ok: true },
      summary: "Cancelled the finish push — paused blocks are back",
      mutatedDate: localDay(ctx),
    };
  },
};
