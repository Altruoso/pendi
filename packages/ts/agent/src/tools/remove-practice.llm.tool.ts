import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";
import { previewCard, removedCard, row } from "./cards";
import { freshProfile, sameLabel, saveProfileAndRebuild } from "./life-profile";

const Input = z.object({
  label: z.string().min(1),
  confirm: z.boolean().optional(),
});

export const removePracticeTool: LlmTool = {
  declaration: {
    name: "remove_practice",
    description:
      "Remove a recurring practice (Life page → You → Cultivate) — only when the user explicitly lets it go ('I'm done with guitar for now'). The timeline rebuilds without it, no guilt attached. For a temporary lull, consider track_rhythm instead (a rhythm waits warmly for its return). Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true.",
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
    const goals = profile.goals ?? [];
    const found = goals.find((g) => sameLabel(g.label, req.label));
    if (!found) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No practice named "${req.label}"`,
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
            cadencePerWeek: found.cadencePerWeek,
          },
        },
        summary: `Awaiting confirmation to remove "${found.label}"`,
        card: previewCard("practice", "remove", found.label, [
          ...row("Category", found.category),
          ...row(
            "Cadence",
            found.cadencePerWeek ? `${found.cadencePerWeek}×/week` : undefined,
          ),
          ...row(
            "Duration",
            found.durationMin ? `${found.durationMin} min` : undefined,
          ),
        ]),
      };
    }
    const next = goals.filter((g) => !sameLabel(g.label, req.label));
    await saveProfileAndRebuild(ctx, { ...profile, goals: next });
    return {
      result: { ok: true },
      summary: `Removed practice "${found.label}"`,
      mutatedDate: todayInTz(),
      card: removedCard("practice", found.label),
    };
  },
};
