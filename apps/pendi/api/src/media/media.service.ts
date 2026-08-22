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
 * Unified media search. Each provider self-reports availability, so an absent
 * key narrows the lineup rather than breaking it.
 *
 * The fan-out itself lives in `@pendi/media-providers`, shared with on-device
 * local mode; this only wires the injected providers in.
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

  /** Null when the provider cannot answer. */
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

  /** Per-title memo: the media dialog and the pursuit editor share this path, so
   *  reopening either within a few minutes must not re-hit the providers. */
  private readonly coverOptionsCache = new Map<
    string,
    { options: string[]; at: number }
  >();
  private static readonly COVER_OPTIONS_TTL_MS = 10 * 60 * 1000;

  /** Deduped https urls, capped, the source's current default first. Empty when
   *  the provider has nothing to offer. */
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

  /** The browser runs the KEYLESS slice on its own IP and the server keeps the
   *  keyed one, running the keyless slice itself only as a timeout fallback. */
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
