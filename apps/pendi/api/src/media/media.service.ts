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

  /** Light per-title memo for the covers fan-out — a picker reopening
   *  within a few minutes (media dialog or pursuit editor, which share this
   *  path) must not re-hit the providers. */
  private readonly coverOptionsCache = new Map<
    string,
    { options: string[]; at: number }
  >();
  private static readonly COVER_OPTIONS_TTL_MS = 10 * 60 * 1000;

  /** Alternative cover images for one item, from its own source (deduped
   *  https urls, capped, the source's current default first). [] when the
   *  provider has nothing to offer. */
  async coverOptions(
    provider: string,
    externalId: string,
    kind: MediaKind,
  ): Promise<string[]> {
    const key = `${provider}:${externalId}:${kind}`;
    const hit = this.coverOptionsCache.get(key);
    if (hit && Date.now() - hit.at < MediaService.COVER_OPTIONS_TTL_MS) {
      return hit.options;
    }
    const options = await coverOptions(
      this.providers,
      provider,
      externalId,
      kind,
    );
    this.coverOptionsCache.set(key, { options, at: Date.now() });
    return options;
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
