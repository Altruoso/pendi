import { z } from "zod";
import type { LlmTool } from "./types";
import { freshProfile, sameLabel } from "./life-profile";

const Input = z.object({ label: z.string().min(1) });

export const removeAmenityTool: LlmTool = {
  declaration: {
    name: "remove_amenity",
    description:
      "Remove an amenity from the user's world (Life page → My world) — only when they explicitly say it's gone ('sold the treadmill', 'moved away from that park').",
    input_schema: {
      type: "object",
      properties: { label: { type: "string" } },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const amenities = profile.amenities ?? [];
    const next = amenities.filter((a) => !sameLabel(a.label, req.label));
    if (next.length === amenities.length) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No amenity named "${req.label}"`,
      };
    }
    await ctx.profiles.save(ctx.userId, { ...profile, amenities: next });
    return { result: { ok: true }, summary: `Removed amenity "${req.label}"` };
  },
};
