import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import type { Commitment } from "@pendi/types";
import { CLOCK, type LlmTool } from "./types";
import { freshProfile, sameLabel, saveProfileAndRebuild } from "./life-profile";

/**
 * Mirrors the Life page's commitment editor 1:1 (My world → Commitments):
 * create or edit a fixed obligation by label; the base schedule rebuilds so
 * the change is on the timeline immediately.
 */
const Input = z.object({
  label: z.string().min(1).max(80),
  newLabel: z.string().min(1).max(80).optional(),
  type: z.enum(["work", "school", "class", "appointment", "other"]).optional(),
  days: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).optional(),
  start: z.string().regex(CLOCK).optional(),
  end: z.string().regex(CLOCK).optional(),
  location: z.string().max(120).nullable().optional(),
  commuteMin: z.number().int().min(0).max(240).optional(),
  natures: z
    .array(z.enum(["personal", "social", "obligation", "leisure"]))
    .optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
});

export const upsertCommitmentTool: LlmTool = {
  declaration: {
    name: "upsert_commitment",
    description:
      "Create or edit a fixed COMMITMENT (Life page → My world): work, school, college, coaching, a standing family duty — the anchors the day plans around, with a commute buffer either side. Matches by label (case-insensitive): existing = only the fields you pass change (newLabel renames); new = days, start and end are required. natures beyond the default obligation only when true (the weekly team dinner is also social). appeal only in the user's own words ('I dread that coaching class'); 'neutral' clears. The timeline rebuilds immediately. For a ONE-OFF event use add_event; for deleting use remove_commitment.",
    input_schema: {
      type: "object",
      properties: {
        label: {
          type: "string",
          description: "The commitment's name (the match key).",
        },
        newLabel: { type: "string", description: "Rename to this." },
        type: {
          type: "string",
          enum: ["work", "school", "class", "appointment", "other"],
        },
        days: {
          type: "array",
          items: {
            type: "string",
            enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          },
        },
        start: { type: "string", description: "HH:MM 24h" },
        end: { type: "string", description: "HH:MM 24h" },
        location: { type: ["string", "null"] },
        commuteMin: {
          type: "integer",
          minimum: 0,
          maximum: 240,
          description: "One-way travel minutes, buffered both sides.",
        },
        natures: {
          type: "array",
          items: {
            type: "string",
            enum: ["personal", "social", "obligation", "leisure"],
          },
        },
        appeal: { type: "string", enum: ["dread", "neutral", "love"] },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const commitments = [...(profile.commitments ?? [])];
    const idx = commitments.findIndex((c) => sameLabel(c.label, req.label));
    if (idx === -1 && (!req.days?.length || !req.start || !req.end)) {
      return {
        result: { ok: false, reason: "not-found" },
        summary: `No commitment named "${req.label}" — creating one needs days, start and end`,
      };
    }
    const base: Commitment =
      idx === -1
        ? {
            id: crypto.randomUUID().slice(0, 8),
            type: req.type ?? "other",
            label: req.label,
            days: req.days!,
            start: req.start!,
            end: req.end!,
            commuteMin: req.commuteMin ?? 0,
          }
        : commitments[idx];
    const next: Commitment = {
      ...base,
      ...(req.newLabel ? { label: req.newLabel } : {}),
      ...(req.type ? { type: req.type } : {}),
      ...(req.days ? { days: req.days } : {}),
      ...(req.start ? { start: req.start } : {}),
      ...(req.end ? { end: req.end } : {}),
      ...(req.location !== undefined
        ? { location: req.location ?? undefined }
        : {}),
      ...(req.commuteMin != null ? { commuteMin: req.commuteMin } : {}),
      ...(req.natures ? { natures: req.natures } : {}),
      ...(req.appeal
        ? { appeal: req.appeal === "neutral" ? undefined : req.appeal }
        : {}),
    };
    if (idx === -1) commitments.push(next);
    else commitments[idx] = next;
    await saveProfileAndRebuild(ctx, { ...profile, commitments });
    return {
      result: { ok: true, label: next.label },
      summary:
        idx === -1
          ? `Added commitment "${next.label}"`
          : `Updated commitment "${next.label}"`,
      mutatedDate: todayInTz(),
    };
  },
};
