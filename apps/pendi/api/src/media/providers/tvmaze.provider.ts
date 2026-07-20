import { Injectable, Logger } from '@nestjs/common';
import type { MediaRelease, MediaSearchResult } from '@pendi/types';
import { TvmazeClient } from '@pendi/media-providers';

/** TVmaze — live-action TV metadata + episode schedule. Keyless. Thin
 *  `@Injectable` shim over the shared `@pendi/media-providers` client. */
@Injectable()
export class TvmazeProvider {
  readonly id = 'tvmaze';
  readonly available = true;
  private readonly logger = new Logger(TvmazeProvider.name);
  private readonly client = new TvmazeClient({
    onWarn: (m) => this.logger.warn(m),
  });

  search(query: string): Promise<MediaSearchResult[]> {
    return this.client.search(query);
  }

  coverOptions(externalId: string): Promise<string[]> {
    return this.client.coverOptions(externalId);
  }

  upcomingFor(externalIds: string[]): Promise<MediaRelease[]> {
    return this.client.upcomingFor(externalIds);
  }
}
