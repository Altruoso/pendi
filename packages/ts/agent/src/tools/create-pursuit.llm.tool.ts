import { z } from "zod";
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
    .default("hours"),
  total: z.number().positive().optional(),
  current: z.number().min(0).default(0),
  targetDate: z.string().regex(DATE).optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
});

/** Mirrors the pursuit editor form 1:1. */
export const createPursuitTool: LlmTool = {
  declaration: {
    name: "create_pursuit",
    description:
      "Create a pursuit — something the user wants to see through. Most are finite (a story game, a book, a milestone); kind 'eternal' is a lifelong practice with no finish line. `nature` tags are COMBINABLE: a funeral is ['social','obligation']; a work meetup ['social','obligation','leisure']; anime with friends ['personal','social','leisure']; the CAT exam ['obligation']. 'leisure' marks restorative-play CHARACTER, the others pick the time budget (obligation wins, then social). NEVER assume an activity's character — leetcode is work for most and leisure for some; when ambiguous ASK the user. Credit pre-existing progress via `current` — never start a started thing at zero. For tracked shows/games prefer promoting from the Life page's media lists.",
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
        },
        total: {
          type: "number",
          description: "The finish line, in units (e.g. HLTB hours)",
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
      },
      required: ["title", "kind"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const p = await ctx.pursuits.create(ctx.userId, {
      title: req.title,
      kind: req.kind,
      nature: req.nature,
      progress: {
        unit: req.unit,
        current: req.current,
        total: req.total,
        minPerUnit: req.unit === "hours" ? 60 : undefined,
      },
      targetDate: req.targetDate,
      appeal: req.appeal === "neutral" ? undefined : req.appeal,
    });
    const endowed =
      req.current > 0 && req.total
        ? ` — already ${Math.round((req.current / req.total) * 100)}% there`
        : "";
    return {
      result: { ok: true, id: p.id },
      summary: `Created pursuit "${req.title}"${endowed}`,
    };
  },
};
