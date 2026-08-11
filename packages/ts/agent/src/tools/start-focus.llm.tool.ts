import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { PortUnavailableError, type LlmTool } from "./types";

const Input = z.object({
  workMin: z.number().int().min(5).max(120).default(25),
  breakMin: z.number().int().min(0).max(60).default(5),
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
  replace: z.boolean().default(false),
  confirm: z.boolean().optional(),
});

export const startFocusTool: LlmTool = {
  declaration: {
    name: "start_focus",
    description:
      "Start the user's focus timer ('start a pomodoro', 'give me 45 minutes on the essay'). The timer lives on the server, so it keeps running with the app closed and every device sees the same one. Defaults are 25/5; pass `workMin`/`breakMin` only when the user names them, and `breakMin: 0` when they want intervals back to back. Link it to what it's FOR with `todoId` when they named a to-do. If a timer is already running the tool says so — ask before passing `replace: true`, which throws the standing one away without recording it.",
    input_schema: {
      type: "object",
      properties: {
        workMin: {
          type: "integer",
          minimum: 5,
          maximum: 120,
          description: "Length of a work interval. Default 25.",
        },
        breakMin: {
          type: "integer",
          minimum: 0,
          maximum: 60,
          description: "Break between intervals. Default 5; 0 = no breaks.",
        },
        todoId: {
          type: "string",
          description: "The to-do this run is for, when they named one.",
        },
        blockUid: {
          type: "string",
          description: "The plan block this run is for, when they named one.",
        },
        replace: {
          type: "boolean",
          description:
            "Abandon a timer that is already running and start this one instead. Records nothing. Only after the user says to.",
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is started — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const shape =
      req.breakMin > 0
        ? `${req.workMin}/${req.breakMin}`
        : `${req.workMin} min, no breaks`;
    const fields = [
      ...row("Work", `${req.workMin} min`),
      ...row("Break", req.breakMin > 0 ? `${req.breakMin} min` : "none"),
      ...row("Replaces the running timer", req.replace ? "yes" : undefined),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("settings", "create", "Focus timer", fields),
        `Start a ${shape} focus timer?`,
      );
    }
    try {
      const live = await ctx.focus.start(ctx.userId, {
        workMin: req.workMin,
        breakMin: req.breakMin,
        todoId: req.todoId,
        blockUid: req.blockUid,
        replace: req.replace,
      });
      return {
        result: {
          ok: true,
          workMin: live.workMin,
          breakMin: live.breakMin,
          phase: live.phase,
          startedAt: live.startedAt,
        },
        summary: `Focus timer started — ${shape}`,
        card: anchorCard("settings", "created", "Focus timer", fields),
      };
    } catch (e) {
      if (e instanceof PortUnavailableError) {
        return {
          result: { ok: false, reason: "needs-server" },
          summary:
            "The focus timer is held by their Pendi server, and this device is running standalone — so there's nothing to start here.",
        };
      }
      throw e;
    }
  },
};
