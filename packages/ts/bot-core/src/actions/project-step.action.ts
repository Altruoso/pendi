import { QUICK_LOG_MIN, applyStep } from "../commands/project.command";
import type { ActionSpec } from "../spec";

/**
 * The two verbs on a project step.
 *
 * **The amount lives here, not in the payload**, and that is the point of the
 * split: a button drawn last week carries only the two ids and the verb, so it
 * logs whatever `QUICK_LOG_MIN` is TODAY — which is the number today's label
 * says. A payload carrying its own amount would let an old button write a
 * figure nobody was shown.
 *
 * Both branches re-read the step before writing, so a step finished on a phone
 * since this button was drawn answers warmly rather than writing again.
 */
export const projectStepAction: ActionSpec<"project.step"> = {
  kind: "project.step",
  run: (ctx, action) =>
    applyStep(
      ctx,
      action.projectId,
      action.stepId,
      action.op === "done" ? { done: true } : { deltaMin: QUICK_LOG_MIN },
    ),
};
