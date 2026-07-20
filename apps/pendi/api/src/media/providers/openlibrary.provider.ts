import { Injectable, Logger } from '@nestjs/common';
import type { MediaSearchResult } from '@pendi/types';
import { OpenLibraryClient } from '@pendi/media-providers';

/** Open Library — books & long-form fiction metadata + covers. Keyless. Thin
 *  `@Injectable` shim over the shared `@pendi/media-providers` client. */
@Injectable()
export class OpenLibraryProvider {
  readonly id = 'openlibrary';
  readonly available = true;
  private readonly logger = new Logger(OpenLibraryProvider.name);
  private readonly client = new OpenLibraryClient({
    onWarn: (m) => this.logger.warn(m),
  });

  search(query: string): Promise<MediaSearchResult[]> {
    return this.client.search(query);
  }

  coverOptions(externalId: string): Promise<string[]> {
    return this.client.coverOptions(externalId);
  }
}
