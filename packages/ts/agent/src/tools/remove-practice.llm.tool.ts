import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";
import { freshProfile, sameLabel, saveProfileAndRebuild } from "./life-profile";

const Input = z.object({ label: z.string().min(1) });

export const removePracticeTool: LlmTool = {
  declaration: {
    name: "remove_practice",
    description:
      "Remove a recurring practice (Life page → Cultivate) — only when the user explicitly lets it go ('I'm done with guitar for now'). The timeline rebuilds without it, no guilt attached. For a temporary lull, consider track_rhythm instead (a rhythm waits warmly for its return).",
    input_schema: {
      type: "object",
      properties: { label: { type: "string" } },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const goals = profile.goals ?? [];
    const next = goals.filter((g) => !sameLabel(g.label, req.label));
    if (next.length === goals.length) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No practice named "${req.label}"`,
      };
    }
    await saveProfileAndRebuild(ctx, { ...profile, goals: next });
    return {
      result: { ok: true },
      summary: `Removed practice "${req.label}"`,
      mutatedDate: todayInTz(),
    };
  },
};
