import { z } from "zod";
import type { LlmTool } from "./types";

export const classifyGameAmenityTool: LlmTool = {
  declaration: {
    name: "classify_game_amenity",
    description:
      "Where does a game belong for THIS user? Three answers, and it is only ever a lean: 'amenity' = an open-ended engine that serves a recurring role in their life (the tags say which: Beat Saber → cardio, Minecraft → creative sandbox, Gran Turismo → sim) — a RESOURCE their days draw on, no totals, no completion talk. 'pursuit' = something they're playing to FINISH, with an ending they progress toward. 'either' = a genuine question mark (Elden Ring is a pursuit for one player and a comfort-loop for another; even a finite platformer like Astro Bot can be a replay/speedrun amenity). The heuristic NEVER declares a game a pursuit on its own, so 'either' means UNDECIDED — do NOT resolve it yourself. Ask the user plainly whether it's something that improves their quality of life / that they'd reach for repeatedly (→ amenity), something they're working to finish (→ pursuit), or just what they unwind with (→ leisure). Their answer always wins; hltbMainHours only leans pursuit, never decides.",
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
