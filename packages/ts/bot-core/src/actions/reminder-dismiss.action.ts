import { dismissReminder } from "../commands/remind.command";
import type { ActionSpec } from "../spec";

/**
 * Clearing one reminder off the bell.
 *
 * Carries the id and nothing else, so the handler re-reads before writing — a
 * reminder cleared on a phone since this button was drawn answers "already
 * cleared" rather than posting a second dismissal at a row that has gone.
 */
export const reminderDismissAction: ActionSpec<"reminder.dismiss"> = {
  kind: "reminder.dismiss",
  run: (ctx, action) => dismissReminder(ctx, action.reminderId),
};
