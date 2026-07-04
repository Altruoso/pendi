import { z } from "zod";
import type { Amenity } from "@pendi/types";
import { anchorCard, fmtList, previewCard, row } from "./cards";
import {
  freshProfile,
  needsConfirmation,
  needsFields,
  sameLabel,
} from "./life-profile";
import type { LlmTool } from "./types";

/**
 * Mirrors the Life page's amenity quick-add (You → Your world → Amenities). Amenities
 * are read at plan-expansion time, so a bare profile save is enough — no
 * schedule rebuild needed.
 */
const Input = z.object({
  label: z.string().min(1).max(80),
  newLabel: z.string().min(1).max(80).optional(),
  category: z
    .enum(["home", "fitness", "outdoor", "tech", "game", "other"])
    .optional(),
  tags: z.array(z.string().max(40)).max(12).optional(),
  openEnded: z.boolean().optional(),
  useDefaults: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

export const upsertAmenityTool: LlmTool = {
  declaration: {
    name: "upsert_amenity",
    description:
      "Add or edit an AMENITY (Life page → You → Your world): a resource the user's days can draw on — home gym, piano, sim rig, the park nearby, a game they replay forever. Matches by label (case-insensitive). Creating a NEW amenity requires category; without it the call returns needs_fields — relay that as one warm question and call again with the answer (edits to an existing amenity stay one-shot; pass only the fields that change, newLabel renames). For a game, call classify_game_amenity FIRST: only file it here (openEnded, never given completion semantics) when it's a resource that serves a recurring role for THIS user (cardio, a creative sandbox, wind-down) — if the verdict is 'either' or you're unsure, ASK whether it improves their quality of life before filing it, and if they're playing it to FINISH, it's tracked media + a pursuit, not an amenity. Use when the user mentions something they own or have access to that could serve their practices.",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string" },
        newLabel: { type: "string" },
        category: {
          type: "string",
          enum: ["home", "fitness", "outdoor", "tech", "game", "other"],
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Lowercase descriptors ('indoor', 'gaming', 'cardio').",
        },
        openEnded: {
          type: "boolean",
          description: "Games only: a repeatable setup with no ending.",
        },
        useDefaults: {
          type: "boolean",
          description:
            "true ONLY when the user explicitly delegated ('use defaults', 'just fill it in', 'you pick') or explicitly said a field is unknown — never on your own initiative. With it, category defaults to 'other'.",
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
    const amenities = [...(profile.amenities ?? [])];
    const idx = amenities.findIndex((a) => sameLabel(a.label, req.label));
    if (idx === -1 && !req.category && !req.useDefaults) {
      return needsFields(
        "amenity",
        req.label,
        ["category"],
        ["tags", "openEnded"],
      );
    }
    const base: Amenity =
      idx === -1
        ? { label: req.label, category: req.category ?? "other", tags: [] }
        : amenities[idx];
    const next: Amenity = {
      ...base,
      ...(req.newLabel ? { label: req.newLabel } : {}),
      ...(req.category ? { category: req.category } : {}),
      ...(req.tags ? { tags: req.tags } : {}),
      ...(req.openEnded != null ? { openEnded: req.openEnded } : {}),
    };
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Category", next.category),
      ...row("Tags", fmtList(next.tags)),
      ...row("Open-ended", next.openEnded ? "yes" : undefined),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard(
          "amenity",
          idx === -1 ? "create" : "update",
          next.label,
          fields,
        ),
        idx === -1
          ? `Add amenity "${next.label}"?`
          : `Update amenity "${next.label}"?`,
      );
    }
    if (idx === -1) amenities.push(next);
    else amenities[idx] = next;
    await ctx.profiles.save(ctx.userId, { ...profile, amenities });
    const unfilledOptional =
      idx === -1
        ? [
            ...(req.tags ? [] : ["tags"]),
            // openEnded only applies to games; don't offer it elsewhere.
            ...(req.openEnded == null && next.category === "game"
              ? ["openEnded"]
              : []),
          ]
        : [];
    return {
      result: {
        ok: true,
        label: next.label,
        ...(unfilledOptional.length ? { unfilledOptional } : {}),
      },
      summary:
        idx === -1
          ? `Added amenity "${next.label}"`
          : `Updated amenity "${next.label}"`,
      card: anchorCard(
        "amenity",
        idx === -1 ? "created" : "updated",
        next.label,
        fields,
      ),
    };
  },
};
