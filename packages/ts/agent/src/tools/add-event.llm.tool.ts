import { z } from "zod";
import { anchorCard, fmtList, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { CLOCK, DATE, type LlmTool } from "./types";

const Input = z.object({
  date: z.string().regex(DATE),
  title: z.string().min(1).max(120),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720),
  kind: z
    .enum(["work", "rest", "movement", "break", "connection", "personal"])
    .default("personal"),
  activityType: z
    .enum(["movement", "focus", "leisure", "rest", "break", "other"])
    .default("other"),
  natures: z
    .array(z.enum(["personal", "social", "obligation", "leisure"]))
    .optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
  confirm: z.boolean().optional(),
});

/** Mirrors the event editor form 1:1 — same fields, same semantics. */
export const addEventTool: LlmTool = {
  declaration: {
    name: "add_event",
    description:
      "Add a NEW one-off event to a specific date (a meeting, an errand, a workout, a funeral, a watch party). Call after get_day_plan confirms the slot makes sense. NOT for putting back something that was removed — that is restore_block_for_day, which returns the block at its own time and length; recreating it here invents both. NOT for a practice the user already keeps (their `goals` carry the real durationMin/preferredWindow) — change the practice with upsert_practice and let the engine place it. Overlaps with existing blocks are allowed when the user asks. `natures` are COMBINABLE tags the balance lenses read (funeral → ['social','obligation']; watch party → ['personal','social','leisure']) — set them when the nature is clear, ask when it isn't.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string" },
        title: { type: "string" },
        startLocal: { type: "string", description: "HH:MM 24h" },
        durationMin: { type: "integer" },
        kind: {
          type: "string",
          enum: ["work", "rest", "movement", "break", "connection", "personal"],
        },
        activityType: {
          type: "string",
          enum: ["movement", "focus", "leisure", "rest", "break", "other"],
          description:
            "The time's character: 'focus' = the mind at work, 'movement' = the body, 'leisure' = restorative play.",
        },
        appeal: {
          type: "string",
          enum: ["dread", "neutral", "love"],
          description:
            "How THIS task sits with the user, ONLY when they said so ('I hate doing taxes' -> dread; 'I could paint all night' -> love). Their words, never your guess: dread gets a first step and honest padding, love gets landing room. Omit otherwise.",
        },
        natures: {
          type: "array",
          items: {
            type: "string",
            enum: ["personal", "social", "obligation", "leisure"],
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["date", "title", "startLocal", "durationMin"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("When", `${req.date} · ${req.startLocal}`),
      ...row("Length", `${req.durationMin} min`),
      ...row("Type", req.activityType),
      ...row("Nature", fmtList(req.natures)),
      ...row("Appeal", req.appeal),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("block", "create", req.title, fields),
        `Add "${req.title}" at ${req.startLocal} on ${req.date}?`,
      );
    }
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
          ...(req.appeal ? { appeal: req.appeal } : {}),
        },
      },
      "llm",
    );
    return {
      result: { ok: true, uid },
      summary: `Added "${req.title}" at ${req.startLocal} on ${req.date}`,
      mutatedDate: req.date,
      card: anchorCard("block", "created", req.title, fields, uid),
    };
  },
};
