import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { LlmTool } from "./types";
import { freshProfile, sameLabel, saveProfileAndRebuild } from "./life-profile";

const Input = z.object({ label: z.string().min(1) });

export const removeCommitmentTool: LlmTool = {
  declaration: {
    name: "remove_commitment",
    description:
      "Remove a fixed commitment from the user's world (Life page → My world) — ONLY when they explicitly say it's gone ('I quit that class', 'no more Saturday shifts'). The timeline rebuilds without it. For skipping a single day, use remove_block_for_day on that day's block instead.",
    input_schema: {
      type: "object",
      properties: { label: { type: "string" } },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const commitments = profile.commitments ?? [];
    const next = commitments.filter((c) => !sameLabel(c.label, req.label));
    if (next.length === commitments.length) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No commitment named "${req.label}"`,
      };
    }
    await saveProfileAndRebuild(ctx, { ...profile, commitments: next });
    return {
      result: { ok: true },
      summary: `Removed commitment "${req.label}"`,
      mutatedDate: todayInTz(),
    };
  },
};
