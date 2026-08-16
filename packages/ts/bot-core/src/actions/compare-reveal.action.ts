import { renderById } from "../commands/compare.command";
import type { ActionSpec } from "../spec";

/**
 * "Show how far everyone's got" — the one deliberate tap the spoiler rule is
 * written around.
 *
 * It re-renders rather than remembering: the reveal lasts exactly one reading,
 * and the next `/compare open` draws its lids again. That is the same rule every
 * button in this package follows, and here it is also the right product answer —
 * a reveal that stuck would quietly turn "I want to know today" into a standing
 * permission nobody granted.
 */
export const compareRevealAction: ActionSpec<"compare.reveal"> = {
  kind: "compare.reveal",
  run: (ctx, a) => renderById(ctx, "mc", a.comparisonId, true),
};
