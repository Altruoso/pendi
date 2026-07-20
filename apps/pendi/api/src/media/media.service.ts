import { Injectable } from '@nestjs/common';
import type { MediaDetail, MediaKind, MediaSearchResponse } from '@pendi/types';
import {
  coverOptions,
  keyedOnlyLineup,
  keylessOnlyLineup,
  mediaDetail,
  searchMedia,
  type MediaProviders,
} from '@pendi/media-providers';
import { IgdbProvider } from './providers/igdb.provider';
import { HltbProvider } from './providers/hltb.provider';
import { AnilistProvider } from './providers/anilist.provider';
import { TmdbProvider } from './providers/tmdb.provider';
import { OpenLibraryProvider } from './providers/openlibrary.provider';
import { TvmazeProvider } from './providers/tvmaze.provider';

/**
 * Unified media search over the free-first provider lineup: AniList
 * (anime/manga, keyless), TMDB (movies/TV, free key), IGDB (games, free
 * Twitch creds, + HowLongToBeat enrichment), Open Library (books, keyless).
 * Webtoons/serial fiction are tracked via their per-title RSS feeds instead.
 * Each provider self-reports availability; absent keys just narrow the lineup.
 *
 * The search/detail fan-out lives in `@pendi/media-providers` (shared with
 * on-device local mode); this service just wires the injected providers in.
 */
@Injectable()
export class MediaService {
  private readonly providers: MediaProviders;

  constructor(
    private readonly igdb: IgdbProvider,
    private readonly hltb: HltbProvider,
    private readonly anilist: AnilistProvider,
    private readonly tmdb: TmdbProvider,
    private readonly openLibrary: OpenLibraryProvider,
    private readonly tvmaze: TvmazeProvider,
  ) {
    this.providers = {
      anilist: this.anilist,
      tmdb: this.tmdb,
      openLibrary: this.openLibrary,
      igdb: this.igdb,
      hltb: this.hltb,
      tvmaze: this.tvmaze,
    };
  }

  /** Provider-backed rich detail; null when the provider can't answer. */
  detail(
    provider: string,
    externalId: string,
    kind: MediaKind,
  ): Promise<MediaDetail | null> {
    return mediaDetail(this.providers, provider, externalId, kind);
  }

  search(query: string, kind?: MediaKind): Promise<MediaSearchResponse> {
    return searchMedia(this.providers, query, kind);
  }

  /** Alternative cover images for one item, from its own source (deduped
   *  https urls, capped). [] when the provider has nothing to offer. */
  coverOptions(
    provider: string,
    externalId: string,
    kind: MediaKind,
  ): Promise<string[]> {
    return coverOptions(this.providers, provider, externalId, kind);
  }

  /** The two halves of the hosted hybrid search: the browser runs the keyless
   *  slice on the user's own IP, the server keeps the keyed slice — and runs
   *  the keyless one itself only as the timeout fallback. */
  searchKeyedOnly(
    query: string,
    kind?: MediaKind,
  ): Promise<MediaSearchResponse> {
    return searchMedia(keyedOnlyLineup(this.providers), query, kind);
  }

  searchKeylessOnly(
    query: string,
    kind?: MediaKind,
  ): Promise<MediaSearchResponse> {
    return searchMedia(keylessOnlyLineup(this.providers), query, kind);
  }
}
