import { promoteMedia } from "../commands/playlist.command";
import { pursuitsByMedia } from "../commands/media-status";
import { copy } from "../copy";
import type { Pursuit } from "@pendi/types";
import type { ActionSpec } from "../spec";

/**
 * The "Start counting" button — promote a tracked title to a pursuit.
 *
 * Carries only the row's id, and re-reads both sides before acting. That is not
 * ceremony: the title may have been promoted from a phone since this button was
 * drawn, and the honest answer to that is "already on your shelf" rather than a
 * second pursuit for one game. Promotion is idempotent on the server too, so
 * the read is belt to that brace — but the read is what lets the REPLY tell the
 * truth about which of the two just happened.
 *
 * A row that has since been deleted gets the same warm line a stale search
 * does, because that is what it is: the thing the button pointed at is gone.
 */
export const playlistPursueAction: ActionSpec<"playlist.pursue"> = {
  kind: "playlist.pursue",

  async run(ctx, action) {
    const [media, pursuits] = await Promise.all([
      ctx.api.getTrackedMedia(),
      ctx.api.getPursuits().catch(() => [] as Pursuit[]),
    ]);
    const row = media.find((m) => m.id === action.mediaId);
    if (!row) return { text: copy.playlist.expired() };
    return promoteMedia(ctx, row, pursuitsByMedia(pursuits).get(row.id));
  },
};
