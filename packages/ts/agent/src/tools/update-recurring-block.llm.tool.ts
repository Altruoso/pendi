import { z } from "zod";
import { CLOCK, type LlmTool } from "./types";
import { today } from "@pendi/engine";

const Input = z.object({
  uid: z.string().min(1),
  title: z.string().min(1).max(120).optional(),
  startLocal: z.string().regex(CLOCK).optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  days: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
});

export const updateRecurringBlockTool: LlmTool = {
  declaration: {
    name: "update_recurring_block",
    description:
      "Change a recurring block on ALL upcoming days (retitle, new time, new duration, different weekdays). Only for standing-schedule changes the user clearly wants everywhere; day-specific tweaks use move_block.",
    input_schema: {
      type: "object",
      properties: {
        uid: { type: "string" },
        title: { type: "string" },
        startLocal: { type: "string" },
        durationMin: { type: "integer" },
        days: {
          type: "array",
          items: {
            type: "string",
            enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          },
        },
        appeal: {
          type: "string",
          enum: ["dread", "neutral", "love"],
          description:
            "How this task sits with the user, ONLY when they said so ('I dread these standups' -> dread). 'neutral' clears a previous mark.",
        },
      },
      required: ["uid"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const version = await ctx.plans.getSchedule(ctx.userId, today());
    if (!version) throw new Error("No standing schedule yet");
    const exists = version.blocks.some((b) => b.uid === req.uid);
    if (!exists) throw new Error(`No recurring block with uid ${req.uid}`);
    const blocks = version.blocks.map((b) =>
      b.uid === req.uid
        ? {
            ...b,
            title: req.title ?? b.title,
            startLocal: req.startLocal ?? b.startLocal,
            durationMin: req.durationMin ?? b.durationMin,
            rrule: req.days?.length
              ? req.days.length >= 7
                ? "FREQ=DAILY"
                : `FREQ=WEEKLY;BYDAY=${req.days.join(",")}`
              : b.rrule,
            appeal:
              req.appeal === "neutral" ? undefined : (req.appeal ?? b.appeal),
          }
        : b,
    );
    await ctx.plans.appendVersion(ctx.userId, {
      blocks,
      validFrom: today(),
      validUntil: null,
      source: "llm",
    });
    // Day changes on a goal block also belong on the profile goal —
    // otherwise the next "recreate schedule" would forget them.
    if (req.days?.length && req.uid.startsWith("goal-")) {
      const stem = req.uid.slice("goal-".length);
      const slugify = (x: string) =>
        x
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
      const fresh = await ctx.profiles.get(ctx.userId).catch(() => null);
      if (fresh) {
        const goals = fresh.goals.map((g) =>
          slugify(g.label) === stem
            ? {
                ...g,
                byDays: req.days!.length >= 7 ? undefined : req.days,
                cadencePerWeek: req.days!.length,
              }
            : g,
        );
        await ctx.profiles
          .save(ctx.userId, { ...fresh, goals })
          .catch(() => {});
      }
    }
    return {
      result: { ok: true },
      summary: `Updated the standing schedule for ${req.uid}`,
      mutatedDate: today(),
    };
  },
};
