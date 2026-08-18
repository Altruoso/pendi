import { markNextEpisode } from "../commands/playlist.command";
import type { ActionSpec } from "../spec";

/** The `+1 ep` button. Carries only the tracked item's id: which episode is
 *  "next" is state that changes on a phone, so it is derived at press time from
 *  a fresh read rather than baked into the button. */
export const playlistEpAction: ActionSpec<"playlist.ep"> = {
  kind: "playlist.ep",
  run: (ctx, action) => markNextEpisode(ctx, action.mediaId),
};
