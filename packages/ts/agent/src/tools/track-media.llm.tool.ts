import { TrackMediaRequest } from "@pendi/types";
import { mediaCard } from "./cards";
import type { LlmTool } from "./types";

const PROVIDER_NAMES: Record<string, string> = {
  anilist: "AniList",
  tmdb: "TMDB",
  igdb: "IGDB",
  openlibrary: "Open Library",
};

export const trackMediaTool: LlmTool = {
  declaration: {
    name: "track_media",
    description:
      "Start tracking a show/manga/game/book for release alerts. ALWAYS the first step when the user names a title: search_media, confirm the pick (title + year) with the user when more than one result plausibly matches, then this tool with the chosen result's provider/externalId/kind/title and its imageUrl so the poster rides along. Use list_upcoming_releases to check what is already tracked.",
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
        imageUrl: {
          type: "string",
          description: "The chosen search result's poster/cover url",
        },
        url: {
          type: "string",
          description: "The chosen search result's provider page url",
        },
      },
      required: ["provider", "externalId", "kind", "title"],
    },
  },
  async run(ctx, input) {
    const req = TrackMediaRequest.parse(input);
    const tracked = await ctx.trackedMedia.track(ctx.userId, req);
    void ctx.releaseSync.syncFor([tracked]);
    const kindName =
      tracked.kind === "tv"
        ? "TV"
        : tracked.kind.charAt(0).toUpperCase() + tracked.kind.slice(1);
    const providerName = PROVIDER_NAMES[tracked.provider] ?? tracked.provider;
    return {
      result: { ok: true, id: tracked.id },
      summary: `Now tracking "${req.title}"`,
      card: mediaCard(tracked, `${kindName} · ${providerName}`),
    };
  },
};
