import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaRelease, MediaSearchResult } from '@pendi/types';
import { IgdbClient } from '@pendi/media-providers';

/**
 * IGDB (igdb.com) — game metadata + box art, free via a Twitch developer
 * application (client-credentials OAuth). No keys configured → provider
 * reports unavailable and the app degrades gracefully. Thin `@Injectable` shim
 * over the shared `@pendi/media-providers` client (token cache + fetch +
 * mapping relocated), keyed off the same Twitch creds.
 */
@Injectable()
export class IgdbProvider {
  readonly id = 'igdb';
  private readonly logger = new Logger(IgdbProvider.name);
  private readonly client: IgdbClient;

  constructor(config: ConfigService) {
    this.client = new IgdbClient({
      clientId: config.get<string>('TWITCH_CLIENT_ID'),
      clientSecret: config.get<string>('TWITCH_CLIENT_SECRET'),
      onWarn: (m) => this.logger.warn(m),
    });
  }

  get available(): boolean {
    return this.client.available;
  }

  searchGames(query: string, limit?: number): Promise<MediaSearchResult[]> {
    return this.client.searchGames(query, limit);
  }

  coverOptions(externalId: string): Promise<string[]> {
    return this.client.coverOptions(externalId);
  }

  upcomingFor(externalIds: string[]): Promise<MediaRelease[]> {
    return this.client.upcomingFor(externalIds);
  }
}
