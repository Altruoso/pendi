import { dismissStored } from "../ai/bridge";
import type { ActionSpec } from "../spec";

/** "Not now". Durable rather than cosmetic: the server flags the stored card so
 *  a reopened chat shows it settled instead of offering the buttons again. */
export const aiDismissAction: ActionSpec<"ai.dismiss"> = {
  kind: "ai.dismiss",
  run: (ctx, action) => dismissStored(ctx, action.nonce),
};
