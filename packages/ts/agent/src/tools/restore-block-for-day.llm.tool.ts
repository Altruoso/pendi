import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { DATE, type LlmTool } from "./types";

/**
 * The inverse of remove_block_for_day, and the reason it had to exist: the
 * remove had no undo, so "put my cardio back" had no correct tool to reach
 * for. What fills that gap otherwise is add_event — which invents a start
 * time and a duration the user never chose, and leaves a look-alike block
 * beside the real practice instead of the practice itself.
 *
 * Restoring is a DELETION, not a creation: drop the day's exclude override and
 * the engine re-places the block exactly where it always was, at its own
 * length, from the user's own practice. Nothing here decides any of that.
 *
 * Manual equivalent: the same undo the day view performs
 * (`DELETE /plans/override`), so neither path can drift from the other.
 */
const Input = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
  title: z.string().max(120).optional(),
  confirm: z.boolean().optional(),
});

export const restoreBlockForDayTool: LlmTool = {
  declaration: {
    name: "restore_block_for_day",
    description:
      "Put a block the user took off a date BACK on it — the undo of remove_block_for_day. Use this whenever they ask to restore, undo, re-add or 'put back' something that was removed: get_day_plan lists those under `removed` with their real uid, original start and length. The block returns exactly as it was, from their own practice or schedule; you choose nothing. NEVER use add_event for this — that invents a time and duration the user never picked and leaves a duplicate next to the real thing.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        uid: {
          type: "string",
          description: "The uid from get_day_plan's `removed` list.",
        },
        title: {
          type: "string",
          description:
            "The block's human title, for the confirmation card (the uid stays the reference).",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["date", "uid"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const label = req.title ?? req.uid;
    const fields = [...row("When", req.date)];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("block", "update", label, fields),
        `Put "${label}" back on ${req.date}?`,
      );
    }
    await ctx.plans.removeOverride(ctx.userId, req.date, req.uid);
    return {
      result: { ok: true },
      summary: `Restored ${label} on ${req.date}`,
      mutatedDate: req.date,
      card: anchorCard("block", "updated", label, fields),
    };
  },
};
