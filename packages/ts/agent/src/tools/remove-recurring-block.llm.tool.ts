import { z } from "zod";

import { previewCard, removedCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";
import { localDay } from "../clock.js";

export const removeRecurringBlockTool: LlmTool = {
  declaration: {
    name: "remove_recurring_block",
    description:
      "Remove a recurring block from the standing schedule ENTIRELY — every upcoming day. Use when the user quit/finished something ('my CAT classes ended', 'I dropped the gym class'). If the block came from a commitment, goal or meal, its profile entry is cleaned up too. For a single day use remove_block_for_day instead; for a missed day report use set_block_outcome.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["uid"],
    },
  },
  async run(ctx, input) {
    const req = z
      .object({ uid: z.string().min(1), confirm: z.boolean().optional() })
      .parse(input);
    const day = localDay(ctx);
    const version = await ctx.plans.getSchedule(ctx.userId, day);
    if (!version) throw new Error("No standing schedule yet");
    const target = version.blocks.find((b) => b.uid === req.uid);
    if (!target) throw new Error(`No recurring block with uid ${req.uid}`);
    const fields = [
      ...row("When", target.startLocal),
      ...row("Length", `${target.durationMin} min`),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("block", "remove", target.title, fields),
        `Remove "${target.title}" from every upcoming day?`,
      );
    }
    // appendVersion also prunes the profile source (commitment/goal/meal).
    await ctx.plans.appendVersion(ctx.userId, {
      blocks: version.blocks.filter((b) => b.uid !== req.uid),
      validFrom: day,
      validUntil: null,
      source: "llm",
    });
    return {
      result: { ok: true },
      summary: `Removed ${req.uid} from the standing schedule`,
      mutatedDate: day,
      card: removedCard("block", target.title),
    };
  },
};
