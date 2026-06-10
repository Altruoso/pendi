import { Injectable } from '@nestjs/common';
import type {
  MediaKind,
  MediaSearchResponse,
  MediaSearchResult,
} from '@pendi/types';
import { IgdbProvider } from './providers/igdb.provider';
import { HltbProvider } from './providers/hltb.provider';

/**
 * Unified media search over the free-first provider lineup. Each provider
 * self-reports availability (env keys); absent providers simply don't answer,
 * so the UI can show what's searchable without anything failing.
 *
 * Providers: IGDB (games — Twitch creds). The release-tracking workstream
 * extends this with AniList (anime/manga), TMDB (movies/TV) and Open Library
 * (books/fiction).
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly igdb: IgdbProvider,
    private readonly hltb: HltbProvider,
  ) {}

  async search(query: string, kind?: MediaKind): Promise<MediaSearchResponse> {
    const providers: string[] = [];
    const results: MediaSearchResult[] = [];

    if ((!kind || kind === 'game') && this.igdb.available) {
      providers.push('igdb');
      const games = await this.igdb.searchGames(query);
      // Best-effort playtime enrichment on the top hits (decorative, parallel).
      const enriched = await Promise.all(
        games.map(async (g, i) => {
          if (i >= 3) return g;
          const hours = await this.hltb.mainHours(g.title);
          return hours != null
            ? { ...g, meta: { ...g.meta, hltbMainHours: hours } }
            : g;
        }),
      );
      results.push(...enriched);
    }

    return { results, providers };
  }
}
