import { MediaKind, type MediaSearchResult } from "@pendi/types";
import { z } from "zod";
import { mediaPickerCard } from "./cards";
import type { LlmTool } from "./types";

const Input = z.object({
  query: z.string(),
  kind: MediaKind.optional(),
});

/** Present-only episodes/hours meta, flattened onto the match so the model can
 *  talk runtime without a second lookup. */
function metaOf(r: MediaSearchResult): Record<string, number> {
  return Object.fromEntries(
    Object.entries(r.meta ?? {}).filter(([, v]) => v != null),
  ) as Record<string, number>;
}

export const searchMediaTool: LlmTool = {
  declaration: {
    name: "search_media",
    description:
      "Search shows/movies/anime/manga/games/books across providers. ALWAYS the first step when the user names a title to track. The matches render to the user as a tappable poster picker — after searching, invite them to tap the one(s) they want (or name a pick) in ONE short sentence; never re-list every match as text. When the user then NAMES a pick in words, confirm it via track_media as usual. Returns provider+externalId+imageUrl to pass straight into track_media.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Title to search for (at least 2 characters).",
        },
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
          description:
            "Narrow to one media kind only when the user was specific about it.",
        },
      },
      required: ["query"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const query = req.query.trim();
    if (query.length < 2) {
      return {
        result: { ok: false, error: "query too short" },
        summary:
          "That query is too short to search — ask the user for a real title.",
      };
    }
    const res = await ctx.mediaSearch.search(query, req.kind);
    if (!res.providers.length) {
      return {
        result: { ok: false, providers: [], matches: [] },
        summary:
          "No media provider answered — movies/TV need a TMDB key and games need IGDB (Twitch) credentials; anime/manga (AniList) and books (Open Library) are keyless. Suggest checking the configured keys in settings.",
      };
    }
    const matches = res.results.slice(0, 8).map((r) => ({
      provider: r.provider,
      externalId: r.externalId,
      kind: r.kind,
      title: r.title,
      ...(r.year != null ? { year: r.year } : {}),
      ...(r.imageUrl ? { imageUrl: r.imageUrl } : {}),
      ...metaOf(r),
    }));
    // The picker card is UI-only (the model keeps seeing `matches`): a poster
    // carousel where each tile's tap commits that ONE title via track_media.
    const card = mediaPickerCard(res.results.slice(0, 8));
    return {
      result: { ok: true, providers: res.providers, matches },
      summary: `Found ${matches.length} match${matches.length === 1 ? "" : "es"} for "${query}"`,
      ...(card ? { card } : {}),
    };
  },
};
