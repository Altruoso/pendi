import { z } from "zod";
import { CLOCK, DATE, type LlmTool } from "./types";

const Input = z.object({
  date: z.string().regex(DATE),
  title: z.string().min(1).max(120),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720),
  kind: z
    .enum(["work", "rest", "movement", "meal", "connection", "personal"])
    .default("personal"),
  activityType: z
    .enum(["movement", "focus", "leisure", "rest", "meal", "other"])
    .default("other"),
  natures: z
    .array(z.enum(["personal", "social", "obligation", "leisure"]))
    .optional(),
});

/** Mirrors the event editor form 1:1 — same fields, same semantics. */
export const addEventTool: LlmTool = {
  declaration: {
    name: "add_event",
    description:
      "Add a one-off event to a specific date (a meeting, an errand, a workout, a funeral, a watch party). Call after get_day_plan confirms the slot makes sense. Overlaps with existing blocks are allowed when the user asks. `natures` are COMBINABLE tags the balance lenses read (funeral → ['social','obligation']; watch party → ['personal','social','leisure']) — set them when the nature is clear, ask when it isn't.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string" },
        title: { type: "string" },
        startLocal: { type: "string", description: "HH:MM 24h" },
        durationMin: { type: "integer" },
        kind: {
          type: "string",
          enum: ["work", "rest", "movement", "meal", "connection", "personal"],
        },
        activityType: {
          type: "string",
          enum: ["movement", "focus", "leisure", "rest", "meal", "other"],
          description:
            "The time's character: 'focus' = the mind at work, 'movement' = the body, 'leisure' = restorative play.",
        },
        natures: {
          type: "array",
          items: {
            type: "string",
            enum: ["personal", "social", "obligation", "leisure"],
          },
        },
      },
      required: ["date", "title", "startLocal", "durationMin"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const uid = `evt-llm-${Math.random().toString(36).slice(2, 8)}`;
    await ctx.plans.applyOverride(
      ctx.userId,
      {
        date: req.date,
        uid,
        op: "add",
        patch: {
          title: req.title,
          startLocal: req.startLocal,
          durationMin: req.durationMin,
          kind: req.kind,
          activityType: req.activityType,
          ...(req.natures?.length ? { natures: req.natures } : {}),
        },
      },
      "llm",
    );
    return {
      result: { ok: true, uid },
      summary: `Added "${req.title}" at ${req.startLocal} on ${req.date}`,
      mutatedDate: req.date,
    };
  },
};
