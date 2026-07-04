import { z } from "zod";
import { anchorCard, fmtList, previewCard, row } from "./cards";
import { needsConfirmation, needsFields } from "./life-profile";
import { DATE, type LlmTool } from "./types";

/** Mirrors the rhythm tracker form 1:1 — no defaults, so an unset field means
 *  "leave it as it is" on an update. `useDefaults` is the delegation flag,
 *  not a form field. */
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
  useDefaults: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

const OPTIONAL_FIELDS = [
  "lastDoneAt",
  "cadenceDays",
  "tags",
  "amenityLabel",
  "notes",
] as const;

/**
 * Record/refresh a "rhythm" — something the user likes to keep coming back to
 * (a chore, a console, a hobby), tracked by when they last did it. Upserts by
 * label: "I last cleaned my desk on Tuesday" updates the existing row's date,
 * never resetting its category/cadence. Creating a NEW rhythm asks for the
 * category (needs_fields) instead of defaulting; updates stay one-shot. The
 * exact same fields the manual tracker form writes (AI.md "AI Is a Feature,
 * Never a Gate").
 */
export const trackRhythmTool: LlmTool = {
  declaration: {
    name: "track_rhythm",
    description:
      "Record or update a 'rhythm' — a thing the user likes to keep coming back to (a chore like 'clean my desk', a device like 'Nintendo Switch', a hobby like 'Beat Saber'), tracked by when they LAST did it. Call when the user says things like 'I last played the Switch a couple weeks ago' or 'I cleaned my desk today' — set lastDoneAt to that date. Upserts by label: if a rhythm with that label exists it's updated one-shot (only the fields you pass change — never ask before refreshing an existing rhythm), else it's created. Creating a NEW rhythm requires category; without it the tool returns needs_fields — relay that as ONE warm question (required first, optional as a light tail) instead of guessing. On a successful create, result.unfilledOptional lists the optional fields left empty — offer them in your confirmation. `cadenceDays` is the ideal gap between doings (used to decide when it's gone quiet); `tags` like 'indoor'/'outdoor' help weather-aware suggestions. This is a convenience over the manual tracker — never the only way to log one. Don't invent rhythms the user hasn't mentioned.",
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
    const norm = req.label.toLowerCase().trim();
    const existing = (await ctx.rhythms.listByUser(ctx.userId)).find(
      (r) => r.label.toLowerCase().trim() === norm,
    );
    const nowIso = new Date().toISOString();

    if (existing) {
      // Only touch the fields the model actually passed — never clobber an
      // existing category/cadence with a default. Edits stay one-shot: no
      // needs_fields on the update path, ever.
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
      // The would-be-saved shape mirrors the patch fallback; both the preview
      // and the committed card read it through the same rhythmFields builder.
      const would = { ...existing, ...patch };
      if (!req.confirm) {
        return needsConfirmation(
          previewCard("rhythm", "update", existing.label, rhythmFields(would)),
          `Update rhythm "${existing.label}"?`,
        );
      }
      const saved =
        (await ctx.rhythms.patch(ctx.userId, existing.id, patch)) ?? would;
      const when = req.lastDoneAt ? ` — last done ${req.lastDoneAt}` : "";
      return {
        result: { ok: true, id: existing.id, updated: true },
        summary: `Updated rhythm "${existing.label}"${when}`,
        card: rhythmCard("updated", saved),
      };
    }

    // Creating NEW needs a category — ask instead of silently defaulting,
    // unless the user explicitly delegated (useDefaults → 'other').
    if (req.category == null && !req.useDefaults) {
      return needsFields(
        "rhythm",
        req.label,
        ["category"],
        [...OPTIONAL_FIELDS],
      );
    }

    // The would-be-created rhythm — previewed through the same rhythmFields
    // builder the committed card uses, so preview and result never drift.
    const pending = {
      label: req.label,
      category: req.category ?? "other",
      lastDoneAt: req.lastDoneAt,
      cadenceDays: req.cadenceDays,
      tags: req.tags ?? [],
      amenityLabel: req.amenityLabel,
      notes: req.notes,
      archived: false,
      createdAt: nowIso,
    };
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("rhythm", "create", req.label, rhythmFields(pending)),
        `Track rhythm "${req.label}"?`,
      );
    }
    const created = await ctx.rhythms.createFor(ctx.userId, pending);
    const unfilledOptional = OPTIONAL_FIELDS.filter((f) => req[f] == null);
    return {
      result: { ok: true, id: created.id, unfilledOptional },
      summary: `Tracking rhythm "${req.label}"`,
      card: rhythmCard("created", created),
    };
  },
};

type RhythmView = {
  id?: string;
  label: string;
  category?: string;
  lastDoneAt?: string;
  cadenceDays?: number;
  tags?: string[];
  amenityLabel?: string;
  notes?: string;
};

/** The tracker form's rows, built ONCE and shared by the preview and the
 *  committed card. Empty optionals produce no row. */
function rhythmFields(saved: RhythmView) {
  return [
    ...row("Category", saved.category),
    ...row("Last done", saved.lastDoneAt),
    ...row(
      "Cadence",
      saved.cadenceDays ? `every ${saved.cadenceDays} days` : undefined,
    ),
    ...row("Tags", fmtList(saved.tags)),
    ...row("Linked amenity", saved.amenityLabel),
    ...row("Notes", saved.notes),
  ];
}

/** Card mirrors the tracker form, built from the SAVED rhythm — what
 *  persisted, never the raw request. */
function rhythmCard(verb: "created" | "updated", saved: RhythmView) {
  return anchorCard("rhythm", verb, saved.label, rhythmFields(saved), saved.id);
}
