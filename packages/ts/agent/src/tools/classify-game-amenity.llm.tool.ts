import { z } from "zod";
import type { LlmTool } from "./types";

export const classifyGameAmenityTool: LlmTool = {
  declaration: {
    name: "classify_game_amenity",
    description:
      "Is a game an open-ended setup (amenity — sessions forever, like Gran Turismo on a sim rig or Beat Saber) or a finishable story (pursuit — like Silksong)? Call when adding or discussing a game whose nature is unclear. Amenity games get no totals, no completion talk, no hour caps. The answer is a SUGGESTION the user can override on the card — never final.",
    input_schema: {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    },
  },
  async run(ctx, input) {
    const req = z.object({ title: z.string().min(1).max(200) }).parse(input);
    const res = await ctx.gameClassifier.classify(req.title);
    return { result: res, summary: `"${req.title}" → ${res.disposition}` };
  },
};
