import { z } from "zod";

import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import type { LlmTool } from "./types";
import { localDay } from "../clock.js";

const Input = z
  .object({
    date: z.iso.date().optional(),
    socialMin: z.number().int().min(0).max(1440).optional(),
    youTimeMin: z.number().int().min(0).max(1440).optional(),
    confirm: z.boolean().optional(),
  })
  .refine((v) => v.socialMin != null || v.youTimeMin != null, {
    message: "log at least one of socialMin / youTimeMin",
  });

/** Mirrors the Balance page's "log what happened" popover. */
export const logCycleActualsTool: LlmTool = {
  declaration: {
    name: "log_cycle_actuals",
    description:
      "Record how many minutes of social time and/or solo you-time ACTUALLY happened in a cycle — reality the plan can't see. Call when the user reports it ('had dinner with friends for two hours' → socialMin:120; 'finally got an afternoon to myself, ~3h' → youTimeMin:180). Convert hours to minutes; date defaults to today. Merge semantics: only the fields you pass change.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD (default today)" },
        socialMin: {
          type: "integer",
          description: "Social/connection minutes that actually happened",
        },
        youTimeMin: {
          type: "integer",
          description: "Solo you-time minutes that actually happened",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const date = req.date ?? localDay(ctx);
    const title = `Time logged for ${date}`;
    if (!req.confirm) {
      const fields = [
        ...row(
          "Social",
          req.socialMin != null ? `${req.socialMin} min` : undefined,
        ),
        ...row(
          "You-time",
          req.youTimeMin != null ? `${req.youTimeMin} min` : undefined,
        ),
      ];
      const askBits = [
        req.socialMin != null &&
          `${Math.round(req.socialMin / 6) / 10}h social`,
        req.youTimeMin != null &&
          `${Math.round(req.youTimeMin / 6) / 10}h you-time`,
      ].filter(Boolean);
      return needsConfirmation(
        previewCard("quotas", "update", title, fields),
        `Log ${askBits.join(" and ")} for ${date}?`,
      );
    }
    const saved = await ctx.plans.logCycleActuals(ctx.userId, {
      date,
      ...(req.socialMin != null ? { socialMin: req.socialMin } : {}),
      ...(req.youTimeMin != null ? { youTimeMin: req.youTimeMin } : {}),
    });
    const bits = [
      saved.socialMin != null &&
        `social ${Math.round(saved.socialMin / 6) / 10}h`,
      saved.youTimeMin != null &&
        `you-time ${Math.round(saved.youTimeMin / 6) / 10}h`,
    ].filter(Boolean);
    return {
      result: { ok: true, actuals: saved },
      summary: `Logged for ${saved.date}: ${bits.join(", ")}`,
      card: anchorCard("quotas", "updated", `Time logged for ${saved.date}`, [
        ...row(
          "Social",
          saved.socialMin != null ? `${saved.socialMin} min` : undefined,
        ),
        ...row(
          "You-time",
          saved.youTimeMin != null ? `${saved.youTimeMin} min` : undefined,
        ),
      ]),
    };
  },
};
