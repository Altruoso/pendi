import { z } from "zod";
import type { LlmTool } from "./types";
import { fmtList, previewCard, removedCard, row } from "./cards";
import { freshProfile, sameLabel } from "./life-profile";

const Input = z.object({
  label: z.string().min(1),
  confirm: z.boolean().optional(),
});

export const removeAmenityTool: LlmTool = {
  declaration: {
    name: "remove_amenity",
    description:
      "Remove an amenity from the user's world (Life page → You → Your world) — only when they explicitly say it's gone ('sold the treadmill', 'moved away from that park'). Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true.",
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
    const profile = await freshProfile(ctx);
    const amenities = profile.amenities ?? [];
    const found = amenities.find((a) => sameLabel(a.label, req.label));
    if (!found) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No amenity named "${req.label}"`,
      };
    }
    if (!req.confirm) {
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: {
            label: found.label,
            category: found.category,
            tags: fmtList(found.tags),
          },
        },
        summary: `Awaiting confirmation to remove "${found.label}"`,
        card: previewCard("amenity", "remove", found.label, [
          ...row("Category", found.category),
          ...row("Tags", fmtList(found.tags)),
        ]),
      };
    }
    const next = amenities.filter((a) => !sameLabel(a.label, req.label));
    await ctx.profiles.save(ctx.userId, { ...profile, amenities: next });
    return {
      result: { ok: true },
      summary: `Removed amenity "${found.label}"`,
      card: removedCard("amenity", found.label),
    };
  },
};
