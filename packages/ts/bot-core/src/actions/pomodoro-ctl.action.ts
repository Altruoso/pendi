import { runFocusOp } from "../commands/focus.command";
import type { ActionSpec } from "../spec";

/** Pause / Resume / Stop on the timer card, and Start for a card that has gone
 *  quiet. Delegates to the command's own branches, so a tap and a typed
 *  `/focus pause` go through the identical compare-and-set path — including the
 *  same conflict handling. */
export const pomodoroCtlAction: ActionSpec<"pomodoro.ctl"> = {
  kind: "pomodoro.ctl",
  run: (ctx, action) => runFocusOp(ctx, action.op),
};
