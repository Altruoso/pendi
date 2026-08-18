import { z } from "zod";
import { anchorCard, previewCard, removedCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { PortUnavailableError, type LlmTool } from "./types";

const Input = z.object({
  outcome: z.enum(["finish", "abandon"]).default("finish"),
  /** Which run the preview was about. Arrives frozen in the card's commit input
   *  on the button path, and echoed by the model on the spoken one — see the
   *  identity check in `run`. */
  startedAt: z.string().optional(),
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
        startedAt: {
          type: "string",
          description:
            "Copy the `startedAt` from this tool's preview result into the commit call, so the tool can confirm it is stopping the run the user reviewed.",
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
        const pending = needsConfirmation(
          previewCard(
            "focus",
            req.outcome === "finish" ? "update" : "remove",
            "Focus timer",
            fields,
          ),
          req.outcome === "finish"
            ? "Stop the focus timer and record the run?"
            : "Stop the focus timer and discard the run?",
        );
        // The run's identity travels back by BOTH routes a confirm can take,
        // because the two are answered by different callers. `commitInput`
        // freezes it into the preview card, so the per-card Confirm button
        // replays a commit that names this run; `result` shows it to the model,
        // which echoes it when the user confirms in words instead. Neither
        // covers the other — the button never consults the model, and a spoken
        // confirm never reads the card.
        return {
          ...pending,
          commitInput: { startedAt: live.startedAt },
          result: {
            ...(pending.result as Record<string, unknown>),
            startedAt: live.startedAt,
          },
        };
      }
      // The preview read the live row and so does this, which means a Confirm
      // held while the timer wrapped up and a NEW one began would stop the new
      // one — the person having agreed to something else entirely. The version
      // CAS cannot catch it: a fresh row starts again at version 1. So the run
      // is identified by when it began, the same way `log_tracker` pins the day
      // it previewed rather than re-deriving one at commit time.
      if (req.startedAt && req.startedAt !== live.startedAt) {
        return {
          result: { ok: false, reason: "different-timer" },
          summary:
            "That run already wrapped up, and the timer going now is a different one — nothing was stopped. Say so, and ask whether they want this one stopped too.",
        };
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
        // A "removed" card belongs to an abandon, where the person DID throw
        // something away. An ordinary finish that was too short to record is
        // not a removal — nothing existed to remove — and dressing it as one
        // reads like the run was deleted for being insufficient. The summary
        // already says what happened.
        card: recorded
          ? anchorCard("focus", "updated", "Focus session", [
              ...row("Intervals", recorded.completedIntervals),
              ...row("Shape", `${recorded.workMin}/${recorded.breakMin} min`),
            ])
          : req.outcome === "abandon"
            ? removedCard("focus", "Focus timer")
            : undefined,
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
