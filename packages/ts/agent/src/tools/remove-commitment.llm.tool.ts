import { z } from "zod";

import type { LlmTool } from "./types";
import { fmtDays, fmtWindow, previewCard, removedCard, row } from "./cards";
import { freshProfile, sameLabel, saveProfileAndRebuild } from "./life-profile";
import { localDay } from "../clock.js";

const Input = z.object({
  label: z.string().min(1),
  confirm: z.boolean().optional(),
});

export const removeCommitmentTool: LlmTool = {
  declaration: {
    name: "remove_commitment",
    description:
      "Remove a fixed commitment from the user's world (Life page → You → Your world) — ONLY when they explicitly say it's gone ('I quit that class', 'no more Saturday shifts'). The timeline rebuilds without it. For skipping a single day, use remove_block_for_day on that day's block instead. Destructive. First call WITHOUT confirm to resolve and preview the target, restate it to the user, and only after their explicit yes IN THIS CONVERSATION call again with confirm:true.",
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
    const commitments = profile.commitments ?? [];
    const found = commitments.find((c) => sameLabel(c.label, req.label));
    if (!found) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No commitment named "${req.label}"`,
      };
    }
    if (!req.confirm) {
      return {
        result: {
          ok: false,
          status: "needs_confirmation",
          target: {
            label: found.label,
            type: found.type,
            days: fmtDays(found.days),
            window: fmtWindow(found.start, found.end),
          },
        },
        summary: `Awaiting confirmation to remove "${found.label}"`,
        card: previewCard("commitment", "remove", found.label, [
          ...row("Type", found.type),
          ...row("Days", fmtDays(found.days)),
          ...row("Time", fmtWindow(found.start, found.end)),
        ]),
      };
    }
    const next = commitments.filter((c) => !sameLabel(c.label, req.label));
    await saveProfileAndRebuild(ctx, { ...profile, commitments: next });
    return {
      result: { ok: true },
      summary: `Removed commitment "${found.label}"`,
      mutatedDate: localDay(ctx),
      card: removedCard("commitment", found.label),
    };
  },
};
