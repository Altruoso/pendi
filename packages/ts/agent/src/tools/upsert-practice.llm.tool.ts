import { z } from "zod";

import type { Goal } from "@pendi/types";
import type { LlmTool } from "./types";
import { anchorCard, fmtDays, fmtList, previewCard, row } from "./cards";
import {
  freshProfile,
  needsConfirmation,
  needsFields,
  sameLabel,
  saveProfileAndRebuild,
} from "./life-profile";
import { localDay } from "../clock.js";

/**
 * Mirrors the Life page's practices editor 1:1 (You → Cultivate → Recurring
 * practices; `profile.goals` in the data model). The base schedule rebuilds
 * so cadence/window changes land on the timeline immediately.
 */
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const Input = z.object({
  label: z.string().min(1).max(80),
  newLabel: z.string().min(1).max(80).optional(),
  category: z
    .enum([
      "exercise",
      "practice",
      "create",
      "play",
      "read",
      "social",
      "relax",
      "chores",
      "other",
    ])
    .optional(),
  cadencePerWeek: z.number().int().min(1).max(7).optional(),
  byDays: z.array(z.enum(WEEKDAYS)).max(7).nullable().optional(),
  durationMin: z.number().int().min(5).max(480).optional(),
  preferredWindow: z
    .enum(["morning", "midday", "afternoon", "evening", "anytime"])
    .optional(),
  commuteMin: z.number().int().min(0).max(240).optional(),
  natures: z
    .array(z.enum(["personal", "social", "obligation", "leisure"]))
    .optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
  useDefaults: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

export const upsertPracticeTool: LlmTool = {
  declaration: {
    name: "upsert_practice",
    description:
      "Create or edit a RECURRING PRACTICE (Life page → You → Cultivate): piano, cardio, reading, art — something they return to weekly, that the engine places into real days. Matches by label (case-insensitive). CREATING a new practice requires category, a cadence (cadencePerWeek OR byDays), and durationMin — when any are missing the tool returns needs_fields instead of guessing; relay it as ONE warm question (offer the optional fields as a light tail). Edits to an existing label stay one-shot: pass only what changes (newLabel renames). Cadence: EITHER cadencePerWeek (Pendi spreads the days) OR byDays (exact weekdays — cadence follows their count; null clears the pins back to a spread). natures only when the user's reading differs from the category default (leetcode is work for most, leisure for some — ASK when ambiguous). appeal only in their own words; 'neutral' clears. The timeline rebuilds immediately. Distinct from a pursuit (finite, see create_pursuit) and a rhythm (loose 'pick it back up' tracker, see track_rhythm).",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string" },
        newLabel: { type: "string" },
        category: {
          type: "string",
          enum: [
            "exercise",
            "practice",
            "create",
            "play",
            "read",
            "social",
            "relax",
            "chores",
            "other",
          ],
        },
        cadencePerWeek: { type: "integer", minimum: 1, maximum: 7 },
        byDays: {
          type: ["array", "null"],
          items: { type: "string", enum: [...WEEKDAYS] },
          description:
            "Exact weekdays (cadence follows their count); null returns to a flexible spread.",
        },
        durationMin: { type: "integer", minimum: 5, maximum: 480 },
        preferredWindow: {
          type: "string",
          enum: ["morning", "midday", "afternoon", "evening", "anytime"],
        },
        commuteMin: { type: "integer", minimum: 0, maximum: 240 },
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
            "true ONLY when the user explicitly delegated ('use defaults', 'just fill it in', 'you pick') or explicitly said a field is unknown — never on your own initiative.",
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
    const goals = [...(profile.goals ?? [])];
    const idx = goals.findIndex((g) => sameLabel(g.label, req.label));
    const creating = idx === -1;
    if (creating && !req.useDefaults) {
      const missing = [
        ...(req.category ? [] : ["category"]),
        ...(req.cadencePerWeek == null && !req.byDays?.length
          ? ["cadencePerWeek or byDays"]
          : []),
        ...(req.durationMin == null ? ["durationMin"] : []),
      ];
      if (missing.length)
        return needsFields("practice", req.label, missing, [
          "preferredWindow",
          "commuteMin",
          "natures",
          "appeal",
        ]);
    }
    const base: Goal = creating
      ? {
          label: req.label,
          category: req.category ?? "other",
          cadencePerWeek: req.cadencePerWeek ?? 3,
          durationMin: req.durationMin ?? 45,
          preferredWindow: req.preferredWindow ?? "anytime",
          commuteMin: 0,
        }
      : goals[idx];
    const next: Goal = {
      ...base,
      ...(req.newLabel ? { label: req.newLabel } : {}),
      ...(req.category ? { category: req.category } : {}),
      ...(req.durationMin != null ? { durationMin: req.durationMin } : {}),
      ...(req.preferredWindow ? { preferredWindow: req.preferredWindow } : {}),
      ...(req.commuteMin != null ? { commuteMin: req.commuteMin } : {}),
      ...(req.natures ? { natures: req.natures } : {}),
      ...(req.appeal
        ? { appeal: req.appeal === "neutral" ? undefined : req.appeal }
        : {}),
    };
    // The form's coupling: picked days pin the cadence to their count;
    // clearing the pins keeps the cadence for Pendi to spread.
    if (req.byDays !== undefined) {
      if (req.byDays === null || req.byDays.length === 0) {
        next.byDays = undefined;
        if (req.cadencePerWeek != null)
          next.cadencePerWeek = req.cadencePerWeek;
      } else {
        next.byDays = req.byDays;
        next.cadencePerWeek = req.byDays.length;
      }
    } else if (req.cadencePerWeek != null) {
      next.cadencePerWeek = req.cadencePerWeek;
      if (base.byDays && base.byDays.length !== req.cadencePerWeek) {
        next.byDays = undefined; // a new spread outranks stale day pins
      }
    }
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Category", next.category),
      ...row(
        "Cadence",
        next.byDays?.length
          ? fmtDays(next.byDays)
          : `${next.cadencePerWeek}×/week`,
      ),
      ...row("Duration", `${next.durationMin} min`),
      ...row("Preferred window", next.preferredWindow),
      ...row("Commute", next.commuteMin ? `${next.commuteMin} min` : undefined),
      ...row("Natures", fmtList(next.natures)),
      ...row("Appeal", next.appeal),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard(
          "practice",
          creating ? "create" : "update",
          next.label,
          fields,
        ),
        creating
          ? `Add practice "${next.label}"?`
          : `Update practice "${next.label}"?`,
      );
    }
    if (creating) goals.push(next);
    else goals[idx] = next;
    await saveProfileAndRebuild(ctx, { ...profile, goals });
    const unfilledOptional = [
      ...(req.preferredWindow ? [] : ["preferredWindow"]),
      ...(req.commuteMin == null ? ["commuteMin"] : []),
      ...(req.natures ? [] : ["natures"]),
      ...(req.appeal ? [] : ["appeal"]),
    ];
    return {
      result: {
        ok: true,
        label: next.label,
        ...(creating && unfilledOptional.length ? { unfilledOptional } : {}),
      },
      summary: creating
        ? `Added practice "${next.label}"`
        : `Updated practice "${next.label}"`,
      mutatedDate: localDay(ctx),
      card: anchorCard(
        "practice",
        creating ? "created" : "updated",
        next.label,
        fields,
      ),
    };
  },
};
