import type { PursuitKind, PursuitUnit } from "@pendi/types";
import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation, needsFields } from "./life-profile";
import { DATE, type LlmTool } from "./types";

const Input = z.object({
  title: z.string().min(1).max(120),
  kind: z.enum([
    "finish-game",
    "finish-show",
    "finish-book",
    "milestone",
    "one-off",
    "eternal",
  ]),
  nature: z
    .array(z.enum(["personal", "social", "obligation", "leisure"]))
    .optional(),
  unit: z
    .enum(["hours", "percent", "episodes", "chapters", "pages", "sessions"])
    .optional(),
  total: z.number().positive().optional(),
  current: z.number().min(0).optional(),
  targetDate: z.string().regex(DATE).optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
  linkedGoalLabel: z.string().min(1).max(120).optional(),
  imageUrl: z.string().optional(),
  mediaId: z.string().optional(),
  useDefaults: z.boolean().optional(),
  confirm: z.boolean().optional(),
});

/** What a finish-kind measures when the user delegated the choice. */
const DEFAULT_UNIT: Partial<Record<PursuitKind, PursuitUnit>> = {
  "finish-game": "hours",
  "finish-show": "episodes",
  "finish-book": "chapters",
};

const FINISH_KINDS = new Set(["finish-game", "finish-show", "finish-book"]);
const OPTIONAL_FIELDS = [
  "nature",
  "current",
  "targetDate",
  "appeal",
  "linkedGoalLabel",
] as const;

/** Mirrors the pursuit editor form 1:1. */
export const createPursuitTool: LlmTool = {
  declaration: {
    name: "create_pursuit",
    description:
      "Create a pursuit — something the user wants to see through. Most are finite (a story game, a book, a milestone); kind 'eternal' is a lifelong practice with no finish line — it NEVER takes a total or target date. The finish kinds (finish-game/finish-show/finish-book) need a progress `unit` and `total` to create: when the user hasn't given them, call anyway — the tool returns needs_fields and you relay it as ONE warm batched question (required first, optional as a light tail); never invent a finish line. `nature` tags are COMBINABLE: a funeral is ['social','obligation']; a work meetup ['social','obligation','leisure']; anime with friends ['personal','social','leisure']; the CAT exam ['obligation']. 'leisure' marks restorative-play CHARACTER, the others pick the time budget (obligation wins, then social). NEVER assume an activity's character — leetcode is work for most and leisure for some; when ambiguous ASK the user. Credit pre-existing progress via `current` — never start a started thing at zero. LIBRARY FIRST for a named game/show/book: search_media then track_media to add it to the library, then create it here with that tracked item's `mediaId` + `imageUrl` so it shows in the library AND the pursuit card carries its poster — never a bare, art-less pursuit when the media exists.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        kind: {
          type: "string",
          enum: [
            "finish-game",
            "finish-show",
            "finish-book",
            "milestone",
            "one-off",
            "eternal",
          ],
        },
        nature: {
          type: "array",
          items: {
            type: "string",
            enum: ["personal", "social", "obligation", "leisure"],
          },
        },
        unit: {
          type: "string",
          enum: [
            "hours",
            "percent",
            "episodes",
            "chapters",
            "pages",
            "sessions",
          ],
          description:
            "What progress is measured in. Required for the finish kinds; defaults to hours elsewhere.",
        },
        total: {
          type: "number",
          description:
            "The finish line, in units (e.g. HLTB hours). Required for the finish kinds; never set for 'eternal'.",
        },
        current: {
          type: "number",
          description: "Progress already made, in units",
        },
        targetDate: { type: "string", description: "YYYY-MM-DD, optional" },
        appeal: {
          type: "string",
          enum: ["dread", "love"],
          description:
            "Only when the user said how it sits with them ('forcing myself through this book' -> dread; 'my comfort game' -> love). Never guessed.",
        },
        linkedGoalLabel: {
          type: "string",
          description:
            "Label of the recurring practice (profile goal) this pursuit advances — only one the user already has.",
        },
        imageUrl: {
          type: "string",
          description:
            "https poster art for the card, e.g. riding along from a search_media result.",
        },
        mediaId: {
          type: "string",
          description:
            "TrackedMedia id when promoting from the user's watch/read/game lists.",
        },
        useDefaults: {
          type: "boolean",
          description:
            "true ONLY when the user explicitly delegated ('use defaults', 'just fill it in', 'you pick') or explicitly said a field is unknown — never on your own initiative. Falls back to a kind-appropriate unit and, for finish-game, the HowLongToBeat main-story estimate; an unknown total stays unset.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["title", "kind"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const finishKind = FINISH_KINDS.has(req.kind);
    if (finishKind && !req.useDefaults) {
      const missing = [
        ...(req.unit == null ? ["unit"] : []),
        ...(req.total == null ? ["total"] : []),
      ];
      if (missing.length)
        return needsFields("pursuit", req.title, missing, [...OPTIONAL_FIELDS]);
    }

    const unit = req.unit ?? DEFAULT_UNIT[req.kind] ?? "hours";
    // An eternal practice carries no finish line or target date — ever.
    let total = req.kind === "eternal" ? undefined : req.total;
    let totalSource: "hltb-estimate" | undefined;
    if (
      total == null &&
      req.useDefaults &&
      req.kind === "finish-game" &&
      unit === "hours"
    ) {
      try {
        const est = await ctx.gameClassifier.classify(req.title);
        if (est.hltbMainHours) {
          total = est.hltbMainHours;
          totalSource = "hltb-estimate";
        }
      } catch {
        // Estimator unavailable — an unknown finish line stays unknown.
      }
    }

    const current = req.current ?? 0;
    const targetDate = req.kind === "eternal" ? undefined : req.targetDate;
    const appeal = req.appeal === "neutral" ? undefined : req.appeal;
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("Kind", req.kind),
      ...row(
        "Progress",
        total != null
          ? `${current}/${total} ${unit}`
          : current > 0
            ? `${current} ${unit}`
            : undefined,
      ),
      ...row("Target date", targetDate),
      ...row("Appeal", appeal),
      ...row("Linked practice", req.linkedGoalLabel),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("pursuit", "create", req.title, fields),
        `Create pursuit "${req.title}"?`,
      );
    }

    const p = await ctx.pursuits.create(ctx.userId, {
      title: req.title,
      kind: req.kind,
      nature: req.nature,
      progress: {
        unit,
        current,
        total,
        minPerUnit: unit === "hours" ? 60 : undefined,
      },
      targetDate,
      appeal,
      linkedGoalLabel: req.linkedGoalLabel,
      imageUrl: req.imageUrl,
      mediaId: req.mediaId,
    });

    const unfilledOptional = [
      ...OPTIONAL_FIELDS.filter(
        (f) =>
          req[f] == null && !(req.kind === "eternal" && f === "targetDate"),
      ),
      ...(req.total == null && req.kind !== "eternal" && total == null
        ? ["total"]
        : []),
    ];
    const endowed =
      p.progress.current > 0 && p.progress.total
        ? ` — already ${Math.round((p.progress.current / p.progress.total) * 100)}% there`
        : "";
    return {
      result: {
        ok: true,
        id: p.id,
        ...(totalSource ? { total, totalSource } : {}),
        unfilledOptional,
      },
      summary: `Created pursuit "${p.title}"${endowed}${
        totalSource ? ` (~${total}h, HowLongToBeat estimate)` : ""
      }`,
      card: anchorCard("pursuit", "created", p.title, fields, p.id),
    };
  },
};
