import { z } from "zod";
import type { FocusStyle } from "@pendi/types";
import { CLOCK, type LlmTool } from "./types";
import { saveProfileAndRebuild } from "./life-profile";

/**
 * Mirrors the Settings › How you focus form 1:1 (docs/ATTENTION_STYLE.md).
 * Every dial is optional and reversible; omitted = keep current, "unset" =
 * clear back to the default planning. The dials describe how someone tends to
 * work — never a diagnosis, and the model must never name one.
 */
const Input = z.object({
  activation: z.enum(["easy", "hard", "unset"]).optional(),
  disengagement: z.enum(["easy", "sticky", "unset"]).optional(),
  recharge: z.enum(["quiet", "engaged", "unset"]).optional(),
  loadShape: z.enum(["fewer-longer", "shorter-varied", "unset"]).optional(),
  timeSense: z.enum(["reliable", "optimistic", "unset"]).optional(),
  focusWindow: z
    .union([
      z.object({
        start: z.string().regex(CLOCK),
        durationMin: z.number().int().min(30).max(600),
      }),
      z.literal("unset"),
    ])
    .optional(),
});

/** Merge one dial: omitted keeps, "unset" clears, a value sets. */
function dial<T>(current: T | undefined, next: T | "unset" | undefined) {
  if (next === undefined) return current;
  return next === "unset" ? undefined : next;
}

export const setFocusStyleTool: LlmTool = {
  declaration: {
    name: "set_focus_style",
    description:
      "Tune how Pendi plans around the user's attention style — the same dials as Settings > How you focus. Use when the user describes how they work: trouble getting started ('I can never start boring things' -> activation:hard), trouble stopping ('I lose whole evenings once I'm into something' -> disengagement:sticky), what restores them ('resting makes me antsy, doing things recharges me' -> recharge:engaged), preferring many short varied blocks vs few long ones (loadShape), chronically underestimating time (timeSense:optimistic), or a reliable peak-focus window ('my sharpest hours are 9 to 12' -> focusWindow). Omit dials the user didn't speak to; pass 'unset' to clear one. NEVER guess from a diagnosis word alone, never store or repeat diagnostic labels, and when a statement is ambiguous ASK instead of setting. Every dial remains editable in Settings.",
    input_schema: {
      type: "object",
      properties: {
        activation: {
          type: "string",
          enum: ["easy", "hard", "unset"],
          description:
            "Task initiation: 'hard' turns on first-step + if-then scaffolds.",
        },
        disengagement: {
          type: "string",
          enum: ["easy", "sticky", "unset"],
          description:
            "'sticky' adds landing room after absorbing blocks and guards meals/wind-down behind them.",
        },
        recharge: {
          type: "string",
          enum: ["quiet", "engaged", "unset"],
          description:
            "'engaged' lets mastery activity count toward restorative you-time.",
        },
        loadShape: {
          type: "string",
          enum: ["fewer-longer", "shorter-varied", "unset"],
          description: "Day shape: block count and minimum block length.",
        },
        timeSense: {
          type: "string",
          enum: ["reliable", "optimistic", "unset"],
          description:
            "'optimistic' widens transition gaps and pads project plans.",
        },
        focusWindow: {
          description:
            "A generic peak-focus window {start:'HH:MM', durationMin} — never assume a substance — or 'unset' to clear.",
          anyOf: [
            {
              type: "object",
              properties: {
                start: { type: "string", description: "HH:MM" },
                durationMin: { type: "number", minimum: 30, maximum: 600 },
              },
              required: ["start", "durationMin"],
            },
            { type: "string", enum: ["unset"] },
          ],
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    // Read-modify-write over a FRESH profile so concurrent edits keep.
    const profile = (await ctx.profiles.get(ctx.userId)) ?? ctx.profile;
    const cur = profile.focusStyle ?? {};
    const next: FocusStyle = {
      activation: dial(cur.activation, req.activation),
      disengagement: dial(cur.disengagement, req.disengagement),
      recharge: dial(cur.recharge, req.recharge),
      loadShape: dial(cur.loadShape, req.loadShape),
      timeSense: dial(cur.timeSense, req.timeSense),
      focusWindow: dial(cur.focusWindow, req.focusWindow),
    };
    const cleaned = Object.values(next).some((v) => v !== undefined)
      ? next
      : undefined;
    // focusWindow (and the other dials) shape the BASE schedule, so the save
    // rebuilds it — mirroring the manual POST /profile.
    await saveProfileAndRebuild(ctx, { ...profile, focusStyle: cleaned });
    const touched = Object.entries(req)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) =>
        v === "unset" ? `${k} cleared` : `${k}: ${JSON.stringify(v)}`,
      );
    return {
      result: { ok: true, focusStyle: cleaned ?? null },
      summary: touched.length
        ? `Tuned how days are shaped (${touched.join(", ")})`
        : "Left your focus style as it was",
    };
  },
};
