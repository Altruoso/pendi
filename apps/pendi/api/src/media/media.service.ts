import { Injectable } from '@nestjs/common';
import type {
  MediaDetail,
  MediaKind,
  MediaSearchResponse,
  MediaSearchResult,
} from '@pendi/types';
import { IgdbProvider } from './providers/igdb.provider';
import { HltbProvider } from './providers/hltb.provider';
import { AnilistProvider } from './providers/anilist.provider';
import { TmdbProvider } from './providers/tmdb.provider';
import { OpenLibraryProvider } from './providers/openlibrary.provider';

/**
 * Unified media search over the free-first provider lineup: AniList
 * (anime/manga, keyless), TMDB (movies/TV, free key), IGDB (games, free
 * Twitch creds, + HowLongToBeat enrichment), Open Library (books, keyless).
 * Webtoons/serial fiction are tracked via their per-title RSS feeds instead.
 * Each provider self-reports availability; absent keys just narrow the lineup.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly igdb: IgdbProvider,
    private readonly hltb: HltbProvider,
    private readonly anilist: AnilistProvider,
    private readonly tmdb: TmdbProvider,
    private readonly openLibrary: OpenLibraryProvider,
  ) {}

  /** Provider-backed rich detail; null when the provider can't answer. */
  async detail(
    provider: string,
    externalId: string,
    kind: MediaKind,
  ): Promise<MediaDetail | null> {
    if (provider === 'anilist' && (kind === 'anime' || kind === 'manga')) {
      return this.anilist.detail(externalId, kind);
    }
    if (provider === 'tmdb' && (kind === 'movie' || kind === 'tv')) {
      return this.tmdb.detail(externalId, kind);
    }
    return null; // igdb/openlibrary/rss items fall back to the tracked row
  }

  async search(query: string, kind?: MediaKind): Promise<MediaSearchResponse> {
    const providers: string[] = [];
    const jobs: Promise<MediaSearchResult[]>[] = [];
    const want = (k: MediaKind) => !kind || kind === k;

    if ((want('anime') || want('manga')) && this.anilist.available) {
      providers.push(this.anilist.id);
      if (want('anime')) jobs.push(this.anilist.search(query, 'anime'));
      if (want('manga')) jobs.push(this.anilist.search(query, 'manga'));
    }
    if ((want('movie') || want('tv')) && this.tmdb.available) {
      providers.push(this.tmdb.id);
      if (want('movie')) jobs.push(this.tmdb.search(query, 'movie'));
      if (want('tv')) jobs.push(this.tmdb.search(query, 'tv'));
    }
    if ((want('book') || want('fiction')) && this.openLibrary.available) {
      providers.push(this.openLibrary.id);
      jobs.push(this.openLibrary.search(query));
    }
    if (want('game') && this.igdb.available) {
      providers.push(this.igdb.id);
      jobs.push(
        this.igdb.searchGames(query).then(async (games) =>
          Promise.all(
            games.map(async (g, i) => {
              if (i >= 3) return g;
              // Full HLTB pace map (main / extras / 100%) — the AI uses it
              // to convert story positions into hours against a finish line.
              const stats = await this.hltb.stats(g.title);
              return stats
                ? {
                    ...g,
                    meta: {
                      ...g.meta,
                      hltbMainHours: stats.mainHours ?? undefined,
                      hltbMainExtraHours: stats.mainExtraHours ?? undefined,
                      hltbCompletionistHours:
                        stats.completionistHours ?? undefined,
                    },
                  }
                : g;
            }),
          ),
        ),
      );
    }

    const settled = await Promise.all(jobs);
    const perJobCap = kind ? 8 : 5;
    const results = settled.flatMap((r) => r.slice(0, perJobCap));
    return { results, providers: [...new Set(providers)] };
  }
}
