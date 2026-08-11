import { z } from "zod";
import { anchorCard, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { PortUnavailableError, type LlmTool } from "./types";

/** The wire code for "a timer is already running" (docs/BOT.md's 409 table).
 *  Spelled here rather than imported: this package is runtime-agnostic and must
 *  not reach into the API, and the same string is what a bot sees over HTTP. */
const FOCUS_ALREADY_ACTIVE = "FOCUS_ALREADY_ACTIVE";

/**
 * Is this the "already running" conflict, whichever runtime raised it?
 *
 * Checked structurally rather than by class, because the two callers raise
 * different objects for the same fact: in-process the server throws a Nest
 * `ConflictException` (the code sits on `response`), while a bot reaching the
 * API over HTTP gets a `PendiApiError` carrying `code` directly.
 */
function isAlreadyActive(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const bag = e as { code?: unknown; response?: unknown };
  if (bag.code === FOCUS_ALREADY_ACTIVE) return true;
  const inner = bag.response as { code?: unknown } | null | undefined;
  return (
    !!inner && typeof inner === "object" && inner.code === FOCUS_ALREADY_ACTIVE
  );
}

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
        previewCard("focus", "create", "Focus timer", fields),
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
        card: anchorCard("focus", "created", "Focus timer", fields),
      };
    } catch (e) {
      if (e instanceof PortUnavailableError) {
        return {
          result: { ok: false, reason: "needs-server" },
          summary:
            "The focus timer is held by their Pendi server, and this device is running standalone — so there's nothing to start here.",
        };
      }
      // "A timer is already running" is an ANSWER, not a fault — the
      // declaration promises the tool says so and offers `replace`. Left to
      // propagate it surfaces from /chat/commit as a bare 409 with no words for
      // the person, which is the one case where the model has something useful
      // to say and no way to hear it. Everything else still throws.
      if (isAlreadyActive(e)) {
        return {
          result: { ok: false, reason: "already-running" },
          summary:
            "There's already a focus timer running — tell them, and say they can ask to replace it if they'd rather start fresh.",
        };
      }
      throw e;
    }
  },
};
