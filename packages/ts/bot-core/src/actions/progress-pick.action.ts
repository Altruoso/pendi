import {
  applyProgress,
  askAmount,
  progressFormValues,
  targetFromPick,
} from "../commands/progress.command";
import { copy } from "../copy";
import type { ActionSpec } from "../spec";

/**
 * Picking a progress target, then saying how much.
 *
 * This is the one action with two halves. `run` answers the select by opening
 * a form; `submit` receives what was typed into it. The form has no identity of
 * its own — the adapter labels the modal with the SAME action id it just
 * dispatched, so the submission arrives back here already knowing which target
 * it belongs to. A form is an action mid-conversation, not a separate concept.
 */
export const progressPickAction: ActionSpec<"progress.pick"> = {
  kind: "progress.pick",

  async run(ctx, action) {
    // Re-resolve rather than trusting the button's label: the pursuit may have
    // been renamed, completed, or deleted since the menu was drawn.
    const target = await targetFromPick(
      ctx,
      action.subject,
      action.id,
      action.extra,
    );
    if (!target) return { text: copy.progress.nothingToLog() };
    return askAmount(target);
  },

  async submit(ctx, action, values) {
    const parsed = progressFormValues.safeParse(values);
    if (!parsed.success) {
      // The only field that can fail is the amount, and the useful thing to say
      // is what shape it should take — not which validator rejected it.
      return { text: copy.general.usage("that amount needs to be a number.") };
    }
    const target = await targetFromPick(
      ctx,
      action.subject,
      action.id,
      action.extra,
    );
    if (!target) return { text: copy.progress.nothingToLog() };
    return applyProgress(ctx, target, parsed.data.amount, parsed.data.note);
  },
};
