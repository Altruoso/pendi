import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { CLOCK, DATE, type LlmTool } from "./types";
import { pinProjectDay, projectStepOfUid } from "./project-block";

const Input = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
  title: z.string().max(120).optional(),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720).optional(),
  confirm: z.boolean().optional(),
});

export const moveBlockTool: LlmTool = {
  declaration: {
    name: "move_block",
    description:
      "Move (and optionally resize) one block on ONE date — e.g. push wind-down after a late class, shift reading to 21:00. Use the uid from get_day_plan. This changes that day only; for every-day changes to recurring blocks use update_recurring_block. Project sessions (uid 'project-…'): the move holds this day only, and durationMin becomes that date's per-day PIN on the step, so the project timeline shows the same minutes (a day's pin is the duration's truth; without durationMin the planned minutes stand).",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string" },
        uid: { type: "string" },
        title: {
          type: "string",
          description:
            "The block's human title from get_day_plan, for the confirmation card (the uid stays the reference).",
        },
        startLocal: { type: "string", description: "HH:MM 24h" },
        durationMin: { type: "integer", description: "Optional new duration" },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["date", "uid", "startLocal"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const label = req.title ?? req.uid;
    const fields = [
      ...row("When", `${req.date} · ${req.startLocal}`),
      ...row("Length", req.durationMin ? `${req.durationMin} min` : undefined),
    ];
    // A placed project session mirrors the day timeline's gestures: new
    // minutes become the step's pin for this date (the gantt learns), the
    // position rides a modify patch the placer honors. Duration is never
    // duplicated into the override — the pin alone owns it.
    const ref = await projectStepOfUid(ctx, req.uid);
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("block", "update", label, fields),
        `Move "${label}" to ${req.startLocal} on ${req.date}?`,
      );
    }
    if (ref) {
      if (req.durationMin) {
        await pinProjectDay(ctx, ref, req.date, req.durationMin);
      }
      await ctx.plans.applyOverride(
        ctx.userId,
        {
          date: req.date,
          uid: req.uid,
          op: "modify",
          patch: { startLocal: req.startLocal },
        },
        "llm",
      );
      return {
        result: { ok: true },
        summary: req.durationMin
          ? `Moved the session to ${req.startLocal} and pinned ${req.durationMin} min on ${req.date}`
          : `Moved the session to ${req.startLocal} on ${req.date}`,
        mutatedDate: req.date,
        card: anchorCard("block", "updated", label, fields, req.uid),
      };
    }
    const overrides = await ctx.overrides.byDate(ctx.userId, req.date);
    const existingAdd = overrides.find(
      (o) => o.uid === req.uid && o.op === "add",
    );
    const patch = {
      ...(existingAdd?.patch ?? {}),
      startLocal: req.startLocal,
      ...(req.durationMin ? { durationMin: req.durationMin } : {}),
    };
    await ctx.plans.applyOverride(
      ctx.userId,
      {
        date: req.date,
        uid: req.uid,
        op: existingAdd ? "add" : "modify",
        patch,
      },
      "llm",
    );
    return {
      result: { ok: true },
      summary: `Moved ${req.uid} to ${req.startLocal} on ${req.date}`,
      mutatedDate: req.date,
      card: anchorCard("block", "updated", req.uid, fields, req.uid),
    };
  },
};
