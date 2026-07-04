import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { Essentials } from "@pendi/types";
import { anchorCard, previewCard, row } from "./cards";
import {
  freshProfile,
  needsConfirmation,
  saveProfileAndRebuild,
} from "./life-profile";
import { CLOCK, type LlmTool } from "./types";

/**
 * Mirrors Essentials (Life > Me): the meal anchors the day is planned around.
 * Each meal is a time, "skip" (never scheduled), or "auto" (engine places it
 * from wake/sleep). Essentials feed the base schedule, so a commit rebuilds it.
 */
const Meal = z
  .union([z.string().regex(CLOCK), z.literal("skip"), z.literal("auto")])
  .optional();

const Input = z.object({
  breakfast: Meal,
  lunch: Meal,
  dinner: Meal,
  confirm: z.boolean().optional(),
});

type MealVal = "skip" | "auto" | string | undefined;

/** Apply one meal choice onto the essentials draft. */
function applyMeal(
  ess: Essentials,
  timeKey: "breakfast" | "lunch" | "dinner",
  skipKey: "skipBreakfast" | "skipLunch" | "skipDinner",
  val: MealVal,
): void {
  if (val === undefined) return;
  if (val === "skip") {
    ess[timeKey] = undefined;
    ess[skipKey] = true;
  } else if (val === "auto") {
    ess[timeKey] = undefined;
    ess[skipKey] = false;
  } else {
    ess[timeKey] = val;
    ess[skipKey] = false;
  }
}

const desc = (val: MealVal) =>
  val === "skip" ? "skipped" : val === "auto" ? "auto-placed" : val;

export const setEssentialsTool: LlmTool = {
  declaration: {
    name: "set_essentials",
    description:
      "Set the user's meal-time anchors — the Essentials the day is planned around (Life > Me). Each meal takes 'HH:MM' to pin a time, 'skip' if they don't eat it (it's never scheduled), or 'auto' to let Pendi place it from their wake/sleep rhythm. Use when the user tells you their meal habits ('I skip breakfast', 'lunch is usually 1pm'). Preview first (omit confirm — nothing saves); commit with confirm:true only after their yes or an override.",
    input_schema: {
      type: "object",
      properties: {
        breakfast: {
          type: "string",
          description: "'HH:MM', 'skip', or 'auto'.",
        },
        lunch: { type: "string", description: "'HH:MM', 'skip', or 'auto'." },
        dinner: { type: "string", description: "'HH:MM', 'skip', or 'auto'." },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);

    const fields = [
      ...(req.breakfast !== undefined
        ? row("Breakfast", desc(req.breakfast))
        : []),
      ...(req.lunch !== undefined ? row("Lunch", desc(req.lunch)) : []),
      ...(req.dinner !== undefined ? row("Dinner", desc(req.dinner)) : []),
    ];
    if (!fields.length) {
      return {
        result: { ok: false, reason: "nothing-to-set" },
        summary: "Nothing to update — no meal was given",
      };
    }
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("profile", "update", "Essentials", fields),
        "Save these meal times?",
      );
    }

    const essentials: Essentials = { ...(profile.essentials ?? {}) };
    applyMeal(essentials, "breakfast", "skipBreakfast", req.breakfast);
    applyMeal(essentials, "lunch", "skipLunch", req.lunch);
    applyMeal(essentials, "dinner", "skipDinner", req.dinner);

    // Meal anchors feed the base schedule → rebuild, mirroring POST /profile.
    await saveProfileAndRebuild(ctx, { ...profile, essentials });
    return {
      result: { ok: true },
      summary: "Updated your meal times",
      // Meal anchors reshape today's base schedule → refresh the Today view.
      mutatedDate: todayInTz(),
      card: anchorCard("profile", "updated", "Essentials", fields),
    };
  },
};
