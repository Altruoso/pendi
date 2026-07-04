import { z } from "zod";
import { previewCard, removedCard, row } from "./cards";
import { sameLabel } from "./life-profile";
import type { LlmTool } from "./types";

const Input = z.object({
  label: z.string().min(1),
  confirm: z.boolean().optional(),
});

export const removeRhythmTool: LlmTool = {
  declaration: {
    name: "remove_rhythm",
    description:
      "Delete a rhythm from the 'pick it back up' tracker — only when the user explicitly wants it gone for good ('delete the Switch rhythm', 'I sold the console'). When they just want it out of suggestions, prefer track_rhythm with archived:true — that tucks it away warmly and keeps the history. Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true.",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string" },
        confirm: {
          type: "boolean",
          description:
            "true ONLY after the user's explicit yes in this conversation. Omit to preview the target without deleting.",
        },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const found = (await ctx.rhythms.listByUser(ctx.userId)).find((r) =>
      sameLabel(r.label, req.label),
    );
    if (!found) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No rhythm named "${req.label}"`,
      };
    }
    if (!req.confirm) {
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: { label: found.label, category: found.category },
        },
        summary: `Awaiting confirmation to remove "${found.label}"`,
        card: previewCard("rhythm", "remove", found.label, [
          ...row("Category", found.category),
          ...row(
            "Cadence",
            found.cadenceDays ? `every ${found.cadenceDays} days` : undefined,
          ),
        ]),
      };
    }
    await ctx.rhythms.remove(ctx.userId, found.id);
    return {
      result: { ok: true },
      summary: `Removed rhythm "${found.label}"`,
      card: removedCard("rhythm", found.label),
    };
  },
};
