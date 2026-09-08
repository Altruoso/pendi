import { z } from "zod";

import type { Commitment } from "@pendi/types";
import { CLOCK, type LlmTool } from "./types";
import {
  anchorCard,
  fmtDays,
  fmtList,
  fmtWindow,
  previewCard,
  row,
} from "./cards";
import {
  freshProfile,
  needsConfirmation,
  needsFields,
  sameLabel,
  saveProfileAndRebuild,
} from "./life-profile";
import { localDay } from "../clock.js";

/**
 * Mirrors the Life page's commitment editor 1:1 (You → Your world → Commitments):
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
  useDefaults: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

export const upsertCommitmentTool: LlmTool = {
  declaration: {
    name: "upsert_commitment",
    description:
      "Create or edit a fixed COMMITMENT (Life page → You → Your world): work, school, college, coaching, a standing family duty — the anchors the day plans around, with a commute buffer either side. Matches by label (case-insensitive). Editing an existing commitment is one-shot: only the fields you pass change (newLabel renames). A NEW commitment requires days, start and end — they are facts about the user's life, never guess them; when any are missing the tool returns needs_fields, which you relay as ONE warm question covering the missing required fields plus the optional ones (type, location, commuteMin, natures, appeal), then call again with the answers. natures beyond the default obligation only when true (the weekly team dinner is also social). appeal only in the user's own words ('I dread that coaching class'); 'neutral' clears. The timeline rebuilds immediately. For a ONE-OFF event use add_event; for deleting use remove_commitment.",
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
        useDefaults: {
          type: "boolean",
          description:
            "true ONLY when the user explicitly delegated ('use defaults', 'just fill it in', 'you pick') or explicitly said a field is unknown — never on your own initiative. Even with useDefaults, days, start and end must come from the user.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const commitments = [...(profile.commitments ?? [])];
    const idx = commitments.findIndex((c) => sameLabel(c.label, req.label));
    if (idx === -1) {
      // days/start/end are facts about the user's life — useDefaults never
      // bypasses this ask.
      const missing = [
        ...(!req.days?.length ? ["days"] : []),
        ...(!req.start ? ["start"] : []),
        ...(!req.end ? ["end"] : []),
      ];
      if (missing.length) {
        return needsFields("commitment", req.label, missing, [
          "type",
          "location",
          "commuteMin",
          "natures",
          "appeal",
        ]);
      }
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
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Type", next.type),
      ...row("Days", fmtDays(next.days)),
      ...row("Time", fmtWindow(next.start, next.end)),
      ...row("Location", next.location),
      ...row("Commute", next.commuteMin ? `${next.commuteMin} min` : undefined),
      ...row("Natures", fmtList(next.natures)),
      ...row("Appeal", next.appeal),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard(
          "commitment",
          idx === -1 ? "create" : "update",
          next.label,
          fields,
        ),
        idx === -1
          ? `Add commitment "${next.label}"?`
          : `Update commitment "${next.label}"?`,
      );
    }
    if (idx === -1) commitments.push(next);
    else commitments[idx] = next;
    await saveProfileAndRebuild(ctx, { ...profile, commitments });
    const unfilledOptional = [
      ...(req.type === undefined ? ["type"] : []),
      ...(req.location === undefined ? ["location"] : []),
      ...(req.commuteMin == null ? ["commuteMin"] : []),
      ...(req.natures === undefined ? ["natures"] : []),
      ...(req.appeal === undefined ? ["appeal"] : []),
    ];
    return {
      result: {
        ok: true,
        label: next.label,
        ...(idx === -1 && unfilledOptional.length ? { unfilledOptional } : {}),
      },
      summary:
        idx === -1
          ? `Added commitment "${next.label}"`
          : `Updated commitment "${next.label}"`,
      mutatedDate: localDay(ctx),
      card: anchorCard(
        "commitment",
        idx === -1 ? "created" : "updated",
        next.label,
        fields,
        next.id,
      ),
    };
  },
};
