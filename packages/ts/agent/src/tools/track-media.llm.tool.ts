import { TrackMediaRequest } from "@pendi/types";
import type { LlmTool } from "./types";

export const trackMediaTool: LlmTool = {
  declaration: {
    name: "track_media",
    description:
      "Start tracking a show/manga/game/book for release alerts. Requires provider+externalId from a prior search — when the user names a title you have not seen ids for, ask them to add it from the Reader, or use list_upcoming_releases to check what is already tracked.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string" },
        externalId: { type: "string" },
        kind: {
          type: "string",
          enum: [
            "anime",
            "manga",
            "movie",
            "tv",
            "game",
            "book",
            "webtoon",
            "fiction",
          ],
        },
        title: { type: "string" },
      },
      required: ["provider", "externalId", "kind", "title"],
    },
  },
  async run(ctx, input) {
    const req = TrackMediaRequest.parse(input);
    const tracked = await ctx.trackedMedia.track(ctx.userId, req);
    void ctx.releaseSync.syncFor([tracked]);
    return {
      result: { ok: true, id: tracked.id },
      summary: `Now tracking "${req.title}"`,
    };
  },
};
