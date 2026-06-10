import { Injectable, Logger } from '@nestjs/common';
import type { MediaSearchResult } from '@pendi/types';

/** Open Library — books & long-form fiction metadata + covers. Keyless. */
@Injectable()
export class OpenLibraryProvider {
  readonly id = 'openlibrary';
  readonly available = true;
  private readonly logger = new Logger(OpenLibraryProvider.name);

  async search(query: string): Promise<MediaSearchResult[]> {
    try {
      const qs = new URLSearchParams({ q: query, limit: '8' });
      const res = await fetch(`https://openlibrary.org/search.json?${qs}`, {
        headers: { 'user-agent': 'Pendi/0.1 (+https://pendi.app)' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Open Library ${res.status}`);
      const data = (await res.json()) as {
        docs?: {
          key: string;
          title: string;
          author_name?: string[];
          first_publish_year?: number;
          cover_i?: number;
        }[];
      };
      return (data.docs ?? []).map((d) => ({
        provider: this.id,
        externalId: d.key.replace('/works/', ''),
        kind: 'book' as const,
        title: d.title,
        imageUrl: d.cover_i
          ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`
          : undefined,
        year: d.first_publish_year,
        url: `https://openlibrary.org${d.key}`,
        subtitle: d.author_name?.slice(0, 2).join(', '),
      }));
    } catch (err) {
      this.logger.warn(`Open Library search failed: ${(err as Error).message}`);
      return [];
    }
  }
}
