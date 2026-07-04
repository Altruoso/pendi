import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import { anchorCard, previewCard, row } from "./cards";
import {
  freshProfile,
  needsConfirmation,
  saveProfileAndRebuild,
} from "./life-profile";
import { CLOCK, type LlmTool } from "./types";

/**
 * Mirrors the "About you" group in Life > Me: the DAY-SHAPING personal fields
 * Pendi may fill from conversation — standing wake/sleep, social battery, and
 * the user's bio (verbatim only). IDENTITY is deliberately absent (name, avatar,
 * dob, sex, location are the user's alone — Settings › Personal details). Bio
 * holds the user's OWN words; Pendi's read of them goes to update_understanding.
 * wake/sleep shape the base schedule, so a commit rebuilds it.
 */
const Input = z.object({
  wake: z.string().regex(CLOCK).optional(),
  sleep: z.string().regex(CLOCK).optional(),
  personality: z.enum(["introvert", "extrovert", "unset"]).optional(),
  bio: z.union([z.string().max(500), z.literal("unset")]).optional(),
  confirm: z.boolean().optional(),
});

export const setAboutYouTool: LlmTool = {
  declaration: {
    name: "set_about_you",
    description:
      "Set the day-shaping personal fields the user has volunteered — the 'About you' group in Life > Me: their standing wake time, standing sleep time, social battery (introvert logs social spend, extrovert logs you-time), and their bio (a line about life right now). Write bio ONLY verbatim from the user's own words — your read of them goes to update_understanding, never here. IDENTITY IS OFF-LIMITS: never name, avatar, date of birth, sex, or location — those are the user's alone and live in Settings. Preview first (omit confirm — nothing saves, the user reviews a card); commit with confirm:true only after their yes or an override. Pass 'unset' to clear personality or bio. Every field stays editable in Life > Me.",
    input_schema: {
      type: "object",
      properties: {
        wake: { type: "string", description: "Standing wake time, HH:MM." },
        sleep: { type: "string", description: "Standing sleep time, HH:MM." },
        personality: {
          type: "string",
          enum: ["introvert", "extrovert", "unset"],
          description: "Social battery; 'unset' clears it back to unsaid.",
        },
        bio: {
          type: "string",
          description:
            "A line about their life right now — VERBATIM from the user only; 'unset' clears it.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);

    // Only the fields the user is setting appear on the card — it reads as
    // "here's what I'll change", not a dump of everything.
    const fields = [
      ...(req.wake ? row("Wake", req.wake) : []),
      ...(req.sleep ? row("Sleep", req.sleep) : []),
      ...(req.personality !== undefined
        ? row(
            "Social battery",
            req.personality === "unset" ? "not set" : req.personality,
          )
        : []),
      ...(req.bio !== undefined
        ? row("Bio", req.bio === "unset" ? "cleared" : req.bio)
        : []),
    ];
    if (!fields.length) {
      return {
        result: { ok: false, reason: "nothing-to-set" },
        summary: "Nothing to update — no about-you field was given",
      };
    }
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("profile", "update", "About you", fields),
        "Save this?",
      );
    }

    const next = {
      ...profile,
      ...(req.wake ? { wake: req.wake } : {}),
      ...(req.sleep ? { sleep: req.sleep } : {}),
      ...(req.personality !== undefined
        ? {
            personality:
              req.personality === "unset" ? undefined : req.personality,
          }
        : {}),
      ...(req.bio !== undefined
        ? { bio: req.bio === "unset" ? undefined : req.bio }
        : {}),
    };
    // wake/sleep shape the base schedule → rebuild, mirroring POST /profile.
    await saveProfileAndRebuild(ctx, next);
    return {
      result: { ok: true },
      summary: "Updated your about-you details",
      // wake/sleep reshape today's base schedule → refresh the Today view.
      ...(req.wake || req.sleep ? { mutatedDate: todayInTz() } : {}),
      card: anchorCard("profile", "updated", "About you", fields),
    };
  },
};
