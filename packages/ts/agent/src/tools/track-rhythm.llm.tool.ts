import { z } from "zod";
import { DATE, type LlmTool } from "./types";

/** Mirrors the rhythm tracker form 1:1 — no defaults, so an unset field means
 *  "leave it as it is" on an update. */
const Input = z.object({
  label: z.string().min(1).max(120),
  category: z
    .enum([
      "chore",
      "hobby",
      "play",
      "movement",
      "social",
      "selfcare",
      "outdoor",
      "other",
    ])
    .optional(),
  lastDoneAt: z.string().regex(DATE).optional(),
  cadenceDays: z.number().int().min(1).max(365).optional(),
  tags: z.array(z.string()).optional(),
  amenityLabel: z.string().optional(),
  notes: z.string().max(500).optional(),
  archived: z.boolean().optional(),
});

/**
 * Record/refresh a "rhythm" — something the user likes to keep coming back to
 * (a chore, a console, a hobby), tracked by when they last did it. Upserts by
 * label: "I last cleaned my desk on Tuesday" updates the existing row's date,
 * never resetting its category/cadence. The exact same fields the manual
 * tracker form writes (AI.md "AI Is a Feature, Never a Gate").
 */
export const trackRhythmTool: LlmTool = {
  declaration: {
    name: "track_rhythm",
    description:
      "Record or update a 'rhythm' — a thing the user likes to keep coming back to (a chore like 'clean my desk', a device like 'Nintendo Switch', a hobby like 'Beat Saber'), tracked by when they LAST did it. Call when the user says things like 'I last played the Switch a couple weeks ago' or 'I cleaned my desk today' — set lastDoneAt to that date. Upserts by label: if a rhythm with that label exists it's updated (only the fields you pass change), else it's created. `cadenceDays` is the ideal gap between doings (used to decide when it's gone quiet); `tags` like 'indoor'/'outdoor' help weather-aware suggestions. This is a convenience over the manual tracker — never the only way to log one. Don't invent rhythms the user hasn't mentioned.",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string" },
        category: {
          type: "string",
          enum: [
            "chore",
            "hobby",
            "play",
            "movement",
            "social",
            "selfcare",
            "outdoor",
            "other",
          ],
        },
        lastDoneAt: {
          type: "string",
          description: "YYYY-MM-DD — when they last did it",
        },
        cadenceDays: {
          type: "number",
          description: "Ideal gap between doings, in days (optional)",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Capability markers like 'indoor', 'outdoor', 'vr'",
        },
        amenityLabel: {
          type: "string",
          description: "Links to a profile amenity by label, when relevant",
        },
        notes: { type: "string" },
        archived: {
          type: "boolean",
          description:
            "true tucks it away (no more suggestions), false brings it back — only on the user's explicit word.",
        },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const norm = req.label.toLowerCase().trim();
    const existing = (await ctx.rhythms.listByUser(ctx.userId)).find(
      (r) => r.label.toLowerCase().trim() === norm,
    );
    const nowIso = new Date().toISOString();

    if (existing) {
      // Only touch the fields the model actually passed — never clobber an
      // existing category/cadence with a default.
      const patch = {
        ...(req.category != null ? { category: req.category } : {}),
        ...(req.lastDoneAt != null ? { lastDoneAt: req.lastDoneAt } : {}),
        ...(req.cadenceDays != null ? { cadenceDays: req.cadenceDays } : {}),
        ...(req.tags != null ? { tags: req.tags } : {}),
        ...(req.amenityLabel != null ? { amenityLabel: req.amenityLabel } : {}),
        ...(req.notes != null ? { notes: req.notes } : {}),
        ...(req.archived != null ? { archived: req.archived } : {}),
        updatedAt: nowIso,
      };
      await ctx.rhythms.patch(ctx.userId, existing.id, patch);
      const when = req.lastDoneAt ? ` — last done ${req.lastDoneAt}` : "";
      return {
        result: { ok: true, id: existing.id, updated: true },
        summary: `Updated rhythm "${existing.label}"${when}`,
      };
    }

    const created = await ctx.rhythms.createFor(ctx.userId, {
      label: req.label,
      category: req.category ?? "other",
      lastDoneAt: req.lastDoneAt,
      cadenceDays: req.cadenceDays,
      tags: req.tags ?? [],
      amenityLabel: req.amenityLabel,
      notes: req.notes,
      archived: false,
      createdAt: nowIso,
    });
    return {
      result: { ok: true, id: created.id },
      summary: `Tracking rhythm "${req.label}"`,
    };
  },
};
