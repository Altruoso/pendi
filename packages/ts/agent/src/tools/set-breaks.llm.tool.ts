import { z } from "zod";
import { todayInTz } from "@pendi/engine";
import {
  DEFAULT_BREAK_MIN,
  essentialsToBreaks,
  type DayBreak,
  type Essentials,
} from "@pendi/types";
import { anchorCard, previewCard, removedCard, row } from "./cards";
import {
  freshProfile,
  needsConfirmation,
  saveProfileAndRebuild,
} from "./life-profile";
import { CLOCK, type LlmTool } from "./types";

/**
 * Mirrors the Breaks editor (Life › You) field for field — the same list, the
 * same defaults, the same rules. This is the accelerator, never the door: every
 * break can be added, retimed, skipped and deleted by hand on that screen, and
 * both paths write the identical `DayBreak`, so the two cannot drift.
 *
 * Breaks feed the base schedule, so a commit rebuilds it.
 */
const Input = z.object({
  /** Match by label (case-insensitive) — the user says "my coffee", not an id. */
  label: z.string().min(1).max(40),
  kind: z.enum(["meal", "drink", "pause"]).optional(),
  /** 'HH:MM' pins it, 'auto' hands placement back to the engine. */
  at: z.union([z.string().regex(CLOCK), z.literal("auto")]).optional(),
  anchor: z.enum(["morning", "midday", "evening"]).optional(),
  durationMin: z.number().int().min(5).max(180).optional(),
  caffeineMg: z.number().int().min(0).max(600).optional(),
  /** Keep it configured but off the calendar. */
  skip: z.boolean().optional(),
  /** Drop it from the list entirely. */
  remove: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

const slug = (s: string) => s.trim().toLowerCase();

export const setBreaksTool: LlmTool = {
  declaration: {
    name: "set_break",
    description:
      "Add, retime or remove one of the user's daily breaks — the meals, coffees and pauses the day is planned around (Life › You › Breaks). Match an existing break by its label, or give a new label to add one. 'kind' is 'meal' (circadian food rules apply), 'drink' (can carry caffeine, which feeds the energy curve) or 'pause' (anything else — a smoke, fresh air, a stretch). 'at' takes 'HH:MM' to pin it or 'auto' to let Pendi place it from 'anchor' (morning/midday/evening). Use when the user tells you their habits ('I skip breakfast', 'I have a coffee around 4'). Preview first (omit confirm — nothing saves); commit with confirm:true only after their yes or an override.",
    input_schema: {
      type: "object",
      properties: {
        label: {
          type: "string",
          description:
            "Which break, by name ('Coffee', 'Lunch'). An unknown name adds a new one.",
        },
        kind: {
          type: "string",
          description:
            "'meal', 'drink', or 'pause'. Defaults to 'pause' on a new break.",
        },
        at: { type: "string", description: "'HH:MM' to pin it, or 'auto'." },
        anchor: {
          type: "string",
          description:
            "'morning' | 'midday' | 'evening' — where an auto-placed break lands.",
        },
        durationMin: { type: "number", description: "Minutes, 5–180." },
        caffeineMg: {
          type: "number",
          description:
            "Caffeine in mg for a drink (a flat white ≈ 130, a mug of tea ≈ 47).",
        },
        skip: {
          type: "boolean",
          description: "True keeps it configured but off the calendar.",
        },
        remove: { type: "boolean", description: "True deletes it outright." },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const breaks = [...essentialsToBreaks(profile.essentials)];
    const idx = breaks.findIndex((b) => slug(b.label) === slug(req.label));

    if (req.remove && idx === -1) {
      return {
        result: { ok: false, reason: "no-such-break" },
        summary: `No break called ${req.label}`,
      };
    }

    const existing = idx === -1 ? null : breaks[idx];
    const next: DayBreak = existing
      ? { ...existing }
      : {
          id: `b${Date.now().toString(36)}`,
          label: req.label.trim(),
          kind: req.kind ?? "pause",
          anchor: req.anchor ?? "midday",
        };
    if (req.kind) next.kind = req.kind;
    if (req.anchor) next.anchor = req.anchor;
    if (req.at) next.at = req.at === "auto" ? undefined : req.at;
    if (req.durationMin) next.durationMin = req.durationMin;
    if (req.caffeineMg !== undefined) next.caffeineMg = req.caffeineMg;
    if (req.skip !== undefined) next.skip = req.skip;

    const fields = req.remove
      ? row("Remove", next.label)
      : [
          ...row("Break", next.label),
          ...row("Kind", next.kind),
          ...row("When", next.at ? next.at : `auto · ${next.anchor}`),
          ...row(
            "Length",
            `${next.durationMin ?? DEFAULT_BREAK_MIN[next.kind]} min`,
          ),
          ...(next.kind === "drink" && next.caffeineMg
            ? row("Caffeine", `${next.caffeineMg} mg`)
            : []),
          ...(next.skip ? row("Scheduled", "no") : []),
        ];

    if (!req.confirm) {
      return needsConfirmation(
        previewCard(
          "profile",
          req.remove ? "remove" : "update",
          "Breaks",
          fields,
        ),
        req.remove ? `Remove ${next.label}?` : `Save ${next.label}?`,
      );
    }

    if (req.remove) breaks.splice(idx, 1);
    else if (idx === -1) breaks.push(next);
    else breaks[idx] = next;

    const essentials: Essentials = { ...(profile.essentials ?? {}), breaks };
    // Breaks feed the base schedule → rebuild, mirroring POST /profile.
    await saveProfileAndRebuild(ctx, { ...profile, essentials });
    return {
      result: { ok: true },
      summary: req.remove ? `Removed ${next.label}` : `Updated ${next.label}`,
      // Breaks reshape today's base schedule → refresh the Today view.
      mutatedDate: todayInTz(),
      card: req.remove
        ? removedCard("profile", next.label)
        : anchorCard("profile", "updated", "Breaks", fields),
    };
  },
};
