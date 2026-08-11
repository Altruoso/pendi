import { logTracker } from "../commands/track.command";
import type { ActionSpec } from "../spec";

/** The `+1` button. The delta rides in the payload rather than being assumed,
 *  so the same action type can carry an undo (`-1`) without a second kind. */
export const trackerLogAction: ActionSpec<"tracker.log"> = {
  kind: "tracker.log",
  run: (ctx, action) => logTracker(ctx, action.trackerId, action.delta),
};
