import { QUICK_LOG_MIN, applyStep } from "../commands/project.command";
import type { ActionSpec } from "../spec";

/**
 * Every verb on a project step — log, done, reopen.
 *
 * **The amount lives here, not in the payload**, and that is the point of the
 * split: a button drawn last week carries only the two ids and the verb, so it
 * logs whatever `QUICK_LOG_MIN` is TODAY — which is the number today's label
 * says. A payload carrying its own amount would let an old button write a
 * figure nobody was shown.
 *
 * Every branch re-reads the step before writing, so a step finished on a phone
 * since this button was drawn answers warmly rather than writing again.
 */
export const projectStepAction: ActionSpec<"project.step"> = {
  kind: "project.step",
  run: (ctx, action) =>
    applyStep(ctx, action.projectId, action.stepId, LOGS[action.op]),
};

/** What each verb says to the endpoint. A table rather than a chain of
 *  ternaries, so a fourth verb is a row and the exhaustiveness is `tsc`'s to
 *  check rather than a reader's. */
const LOGS: Record<
  "log" | "done" | "reopen",
  { deltaMin?: number; done?: boolean }
> = {
  log: { deltaMin: QUICK_LOG_MIN },
  done: { done: true },
  // The way back. `done: false` reopens a finished step server-side, which is
  // why this needs no separate endpoint and no confirm step of its own.
  reopen: { done: false },
};
