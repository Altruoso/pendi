import { MediaKind, type MediaSearchResult } from "@pendi/types";
import { z } from "zod";
import { mediaPickerCard } from "./cards";
import type { LlmTool } from "./types";

const Input = z.object({
  query: z.string().optional(),
  titles: z.array(z.string()).max(8).optional(),
  kind: MediaKind.optional(),
});

/** Present-only episodes/hours meta, flattened onto the match so the model can
 *  talk runtime without a second lookup. */
function metaOf(r: MediaSearchResult): Record<string, number> {
  return Object.fromEntries(
    Object.entries(r.meta ?? {}).filter(([, v]) => v != null),
  ) as Record<string, number>;
}

/** The model-facing match shape (the picker card is UI-only on top of this). */
function matchOf(r: MediaSearchResult) {
  return {
    provider: r.provider,
    externalId: r.externalId,
    kind: r.kind,
    title: r.title,
    ...(r.year != null ? { year: r.year } : {}),
    ...(r.imageUrl ? { imageUrl: r.imageUrl } : {}),
    ...metaOf(r),
  };
}

export const searchMediaTool: LlmTool = {
  declaration: {
    name: "search_media",
    description:
      "Search shows/movies/anime/manga/games/books across providers. Two modes: " +
      "`query` — ALWAYS the first step when the user names a title to track. " +
      "`titles` — batch-resolve for RECOMMENDATION asks ('list me some good ongoing animes'): " +
      "choose 4–8 concrete titles yourself (web-search first when the ask needs currency — " +
      "'ongoing', 'this season', 'new'), then pass them here in one call. Either way the " +
      "matches render to the user as a tappable poster picker — invite them to tap their " +
      "pick(s) (or name one) in ONE short sentence; never re-list every match as text. When " +
      "the user then NAMES a pick in words, confirm it via track_media as usual. Returns " +
      "provider+externalId+imageUrl to pass straight into track_media.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Title to search for (at least 2 characters). Use for a user-named title; mutually exclusive with `titles`.",
        },
        titles: {
          type: "array",
          items: { type: "string" },
          description:
            "Up to 8 concrete titles YOU chose for a recommendation ask — each resolves to its best provider match and all render as ONE picker.",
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
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);

    // ── Batch mode: resolve the model's OWN picks into one picker ────────────
    const titles = (req.titles ?? []).map((t) => t.trim()).filter(Boolean);
    if (titles.length) {
      const resolveOne = async (
        title: string,
        kind?: MediaKind,
      ): Promise<MediaSearchResult | null> => {
        try {
          const res = await ctx.mediaSearch.search(title, kind);
          // Prefer the exact-title hit; otherwise trust provider ranking.
          const exact = res.results.find(
            (r) => r.title.toLowerCase() === title.toLowerCase(),
          );
          return exact ?? res.results[0] ?? null;
        } catch {
          return null;
        }
      };
      // A small worker pool instead of a full-width Promise.all: an 8-wide
      // burst trips the providers' transient network failures (observed as
      // TMDB "fetch failed"), which read back as bogus misses.
      const queue = titles.slice(0, 8).map((title, i) => ({ title, i }));
      const settled: { title: string; hit: MediaSearchResult | null }[] =
        new Array(queue.length);
      await Promise.all(
        Array.from({ length: Math.min(3, queue.length) }, async () => {
          for (;;) {
            const next = queue.shift();
            if (!next) return;
            let hit = await resolveOne(next.title, req.kind);
            // Fallback pass: a kind narrowed to the wrong shelf (an animated
            // "tv" pick, a movie guessed as a show) searches only one
            // provider — retry the miss across ALL of them.
            if (!hit && req.kind) hit = await resolveOne(next.title);
            settled[next.i] = { title: next.title, hit };
          }
        }),
      );
      // One entry per distinct provider item — two picks can resolve alike.
      const seen = new Set<string>();
      const resolved: MediaSearchResult[] = [];
      const missed: string[] = [];
      for (const { title, hit } of settled) {
        if (!hit) {
          missed.push(title);
          continue;
        }
        const id = `${hit.provider}:${hit.externalId}`;
        if (!seen.has(id)) {
          seen.add(id);
          resolved.push(hit);
        }
      }
      if (!resolved.length) {
        return {
          result: { ok: false, matches: [], missed },
          summary:
            "None of those titles resolved on the providers — try slightly different or more canonical names.",
        };
      }
      const card = mediaPickerCard(resolved);
      return {
        result: { ok: true, matches: resolved.map(matchOf), missed },
        summary: `Resolved ${resolved.length} of ${titles.length} title${titles.length === 1 ? "" : "s"}`,
        ...(card ? { card } : {}),
      };
    }

    // ── Query mode: one user-named title ─────────────────────────────────────
    const query = (req.query ?? "").trim();
    if (query.length < 2) {
      return {
        result: { ok: false, error: "query too short" },
        summary:
          "Pass a title in `query` (at least 2 characters) or your picks in `titles`.",
      };
    }
    const res = await ctx.mediaSearch.search(query, req.kind);
    if (!res.providers.length) {
      return {
        result: { ok: false, providers: [], matches: [] },
        summary:
          "No media provider answered — games need IGDB (Twitch) credentials; TV (TVmaze, plus TMDB when keyed), movies (TMDB key), anime/manga (AniList), and books (Open Library) all work keyless. Suggest checking the configured keys in settings.",
      };
    }
    const matches = res.results.slice(0, 8).map(matchOf);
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
