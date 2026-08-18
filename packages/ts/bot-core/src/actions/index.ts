// The action registry — one spec per file, assembled statically.
//
// Static because the set of buttons a build can honour must be knowable without
// running it: an adapter registers what it can draw, and a decoded action for a
// kind that isn't here has to fail as "old button", not as a crash.

import { copy } from "../copy";
import type { BotCtx } from "../ctx";
import type { Reply } from "../replies";
import type { ActionSpec } from "../spec";
import { aiCommitAction } from "./ai-commit.action";
import { aiDismissAction } from "./ai-dismiss.action";
import { compareRevealAction } from "./compare-reveal.action";
import { hangoutRsvpAction } from "./hangout-rsvp.action";
import { linkUnlinkAction } from "./link-unlink.action";
import { mediaTrackAction } from "./media-track.action";
import { pageTurnAction } from "./page-turn.action";
import { playlistEpAction } from "./playlist-ep.action";
import { playlistPursueAction } from "./playlist-pursue.action";
import { pomodoroCtlAction } from "./pomodoro-ctl.action";
import { progressPickAction } from "./progress-pick.action";
import { projectStepAction } from "./project-step.action";
import { reminderDismissAction } from "./reminder-dismiss.action";
import { todoDoneAction } from "./todo-done.action";
import { trackerLogAction } from "./tracker-log.action";
import type { BotAction } from "./types";

/** Every button this build can honour. Order is stable and cosmetic; lookup is
 *  by kind. */
export const BOT_ACTIONS: ActionSpec[] = [
  todoDoneAction,
  trackerLogAction,
  mediaTrackAction,
  playlistEpAction,
  playlistPursueAction,
  progressPickAction,
  pomodoroCtlAction,
  reminderDismissAction,
  projectStepAction,
  hangoutRsvpAction,
  compareRevealAction,
  pageTurnAction,
  aiCommitAction,
  aiDismissAction,
  linkUnlinkAction,
] as ActionSpec[];

const byKind = new Map(BOT_ACTIONS.map((a) => [a.kind, a]));

/**
 * Run a decoded action, optionally with the values from its form.
 *
 * `ref` never reaches here — the pipeline resolves it into the real action
 * first, so a spilled payload and an inline one are indistinguishable to every
 * spec.
 */
export async function dispatchAction(
  ctx: BotCtx,
  action: BotAction,
  values?: Record<string, string>,
): Promise<Reply> {
  const spec = byKind.get(action.kind);
  // A kind we have no spec for is the same event as an undecodable id: the
  // button predates this build.
  if (!spec) return { text: copy.general.staleButton() };

  if (values) {
    if (!spec.submit) return { text: copy.general.staleButton() };
    return spec.submit(ctx, action as never, values);
  }
  return spec.run(ctx, action as never);
}
