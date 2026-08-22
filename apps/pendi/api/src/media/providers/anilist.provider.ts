import { Injectable, Logger } from '@nestjs/common';
import type {
  MediaDetail,
  MediaRelease,
  MediaSearchResult,
} from '@pendi/types';
import { AnilistClient } from '@pendi/media-providers';

/** An `@Injectable` shim over the `@pendi/media-providers` client, which
 *  on-device local mode shares. Its warnings ride the Nest logger. */
@Injectable()
export class AnilistProvider {
  readonly id = 'anilist';
  readonly available = true; // keyless
  private readonly logger = new Logger(AnilistProvider.name);
  private readonly client = new AnilistClient({
    onWarn: (m) => this.logger.warn(m),
  });

  detail(
    externalId: string,
    kind: 'anime' | 'manga',
  ): Promise<MediaDetail | null> {
    return this.client.detail(externalId, kind);
  }

  coverOptions(externalId: string): Promise<string[]> {
    return this.client.coverOptions(externalId);
  }

  search(query: string, kind: 'anime' | 'manga'): Promise<MediaSearchResult[]> {
    return this.client.search(query, kind);
  }

  upcomingEpisodes(
    externalIds: string[],
    days?: number,
  ): Promise<MediaRelease[]> {
    return this.client.upcomingEpisodes(externalIds, days);
  }
}
