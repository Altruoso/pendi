import { z } from "zod";
import { anchorCard, previewCard, removedCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { PortUnavailableError, type LlmTool } from "./types";

const Input = z.object({
  outcome: z.enum(["finish", "abandon"]).default("finish"),
  confirm: z.boolean().optional(),
});

export const stopFocusTool: LlmTool = {
  declaration: {
    name: "stop_focus",
    description:
      "Stop the user's running focus timer. `finish` (the default) writes the run down; `abandon` throws it away, which is the right one for a mis-tap or a timer they never actually sat down for. A finish with no COMPLETED interval records nothing either way — a stopwatch stopped at four minutes is not a pomodoro, and filing one would inflate their focus stats. Don't call this to pause: pausing is a button on a timer they're looking at.",
    input_schema: {
      type: "object",
      properties: {
        outcome: {
          type: "string",
          enum: ["finish", "abandon"],
          description:
            "finish = record what was completed; abandon = discard the run.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is stopped — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    try {
      const live = await ctx.focus.get(ctx.userId);
      if (!live) {
        return {
          result: { ok: false, reason: "not-running" },
          summary: "No focus timer is running.",
        };
      }
      const fields = [
        ...row("Started", live.startedAt.slice(0, 16).replace("T", " ")),
        ...row("Shape", `${live.workMin}/${live.breakMin} min`),
        ...row(
          "Outcome",
          req.outcome === "finish" ? "record it" : "discard it",
        ),
      ];
      if (!req.confirm) {
        return needsConfirmation(
          previewCard(
            "settings",
            req.outcome === "finish" ? "update" : "remove",
            "Focus timer",
            fields,
          ),
          req.outcome === "finish"
            ? "Stop the focus timer and record the run?"
            : "Stop the focus timer and discard the run?",
        );
      }
      const out = await ctx.focus.stop(ctx.userId, {
        version: live.version,
        outcome: req.outcome,
      });
      const recorded = out.recorded;
      return {
        result: {
          ok: true,
          recorded: recorded
            ? { completedIntervals: recorded.completedIntervals }
            : null,
        },
        summary: recorded
          ? `Focus timer stopped — ${recorded.completedIntervals} interval${recorded.completedIntervals === 1 ? "" : "s"} recorded`
          : req.outcome === "abandon"
            ? "Focus timer stopped, nothing recorded"
            : "Focus timer stopped — no completed interval, so nothing was recorded",
        card: recorded
          ? anchorCard("settings", "updated", "Focus session", [
              ...row("Intervals", recorded.completedIntervals),
              ...row("Shape", `${recorded.workMin}/${recorded.breakMin} min`),
            ])
          : removedCard("settings", "Focus timer"),
      };
    } catch (e) {
      if (e instanceof PortUnavailableError) {
        return {
          result: { ok: false, reason: "needs-server" },
          summary:
            "The focus timer is held by their Pendi server, and this device is running standalone — so there's nothing to stop here.",
        };
      }
      throw e;
    }
  },
};
