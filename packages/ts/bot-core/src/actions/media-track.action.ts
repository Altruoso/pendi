import type { MediaSearchResult } from "@pendi/types";
import { copy } from "../copy";
import type { ActionSpec } from "../spec";

/**
 * The "Add to playlist" button.
 *
 * The search hit it acts on was parked in the pending store when the results
 * were drawn — a provider, an external id, a kind, a title, artwork and
 * metadata do not fit in a button id, and re-running the search on press could
 * return different results and add the wrong thing.
 *
 * `take` is single-use, so a double tap adds once. The second press finds
 * nothing and says so, which is the honest answer: the first one worked.
 */
export const mediaTrackAction: ActionSpec<"media.track"> = {
  kind: "media.track",
  async run(ctx, action) {
    const hit = (await ctx.store.take(
      action.nonce,
    )) as MediaSearchResult | null;
    if (!hit) return { text: copy.playlist.expired() };

    // The search shape marks absent fields with null; the track request wants
    // them simply missing.
    const tracked = await ctx.api.trackMedia({
      kind: hit.kind,
      provider: hit.provider,
      externalId: hit.externalId,
      title: hit.title,
      ...(hit.imageUrl ? { imageUrl: hit.imageUrl } : {}),
      ...(hit.url ? { url: hit.url } : {}),
      ...(hit.meta ? { meta: hit.meta } : {}),
    });
    return { text: copy.playlist.added(tracked.title) };
  },
};
