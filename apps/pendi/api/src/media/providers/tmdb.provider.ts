import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  MediaDetail,
  MediaRelease,
  MediaSearchResult,
} from '@pendi/types';
import { TmdbClient } from '@pendi/media-providers';

/** TMDB — movies & TV (incl. anime films/series) with poster art. Free key.
 *  Thin `@Injectable` shim over the shared `@pendi/media-providers` client;
 *  availability + fetch + mapping are relocated there, keyed off the same
 *  `TMDB_API_KEY`. */
@Injectable()
export class TmdbProvider {
  readonly id = 'tmdb';
  private readonly logger = new Logger(TmdbProvider.name);
  private readonly client: TmdbClient;

  constructor(config: ConfigService) {
    this.client = new TmdbClient({
      apiKey: config.get<string>('TMDB_API_KEY'),
      onWarn: (m) => this.logger.warn(m),
    });
  }

  get available(): boolean {
    return this.client.available;
  }

  search(query: string, kind: 'movie' | 'tv'): Promise<MediaSearchResult[]> {
    return this.client.search(query, kind);
  }

  detail(
    externalId: string,
    kind: 'movie' | 'tv',
  ): Promise<MediaDetail | null> {
    return this.client.detail(externalId, kind);
  }

  coverOptions(externalId: string, kind: 'movie' | 'tv'): Promise<string[]> {
    return this.client.coverOptions(externalId, kind);
  }

  upcomingFor(
    items: { externalId: string; kind: 'movie' | 'tv' }[],
  ): Promise<MediaRelease[]> {
    return this.client.upcomingFor(items);
  }
}
