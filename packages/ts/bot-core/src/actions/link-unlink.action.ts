import { unlinkConfirmReply } from "../commands/link.command";
import { copy } from "../copy";
import type { ActionSpec } from "../spec";

/**
 * Disconnecting, in two taps.
 *
 * The first press only asks. Nothing in this package is destructive in one
 * gesture, and a link is something the person had to open a browser and sign in
 * to grant — losing it to a mis-tap on a phone would be the bot being careless
 * with something they took trouble over.
 */
export const linkUnlinkAction: ActionSpec<"link.unlink"> = {
  kind: "link.unlink",
  async run(ctx, action) {
    if (!action.confirmed) return unlinkConfirmReply();
    await ctx.unlink();
    return { text: copy.link.unlinkDone() };
  },
};
