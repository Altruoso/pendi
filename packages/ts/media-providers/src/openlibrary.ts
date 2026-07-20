import type { MediaSearchResult } from "@pendi/types";
import type { OpenLibraryPort, ProviderClientOptions } from "./ports.js";

/** Open Library — books & long-form fiction metadata + covers. Keyless. */
export class OpenLibraryClient implements OpenLibraryPort {
  readonly id = "openlibrary";
  readonly available = true;
  private readonly fetch: typeof globalThis.fetch;
  private readonly onWarn: (msg: string) => void;

  constructor(options: ProviderClientOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.onWarn = options.onWarn ?? (() => {});
  }

  /** Alternative covers for one work: its covers list at the large size.
   *  `externalId` is the works key (OL…W) the search results carry. */
  async coverOptions(externalId: string): Promise<string[]> {
    try {
      const res = await this.fetch(
        `https://openlibrary.org/works/${encodeURIComponent(externalId)}.json`,
        {
          headers: { "user-agent": "Pendi/0.1 (+https://pendi.io)" },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!res.ok) throw new Error(`Open Library ${res.status}`);
      const data = (await res.json()) as { covers?: number[] };
      return (data.covers ?? [])
        .filter((n): n is number => typeof n === "number" && n > 0)
        .map((n) => `https://covers.openlibrary.org/b/id/${n}-L.jpg`);
    } catch (err) {
      this.onWarn(`Open Library covers failed: ${(err as Error).message}`);
      return [];
    }
  }

  async search(query: string): Promise<MediaSearchResult[]> {
    try {
      const qs = new URLSearchParams({ q: query, limit: "8" });
      const res = await this.fetch(
        `https://openlibrary.org/search.json?${qs}`,
        {
          headers: { "user-agent": "Pendi/0.1 (+https://pendi.io)" },
          signal: AbortSignal.timeout(10_000),
        },
      );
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
        externalId: d.key.replace("/works/", ""),
        kind: "book" as const,
        title: d.title,
        imageUrl: d.cover_i
          ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`
          : undefined,
        year: d.first_publish_year,
        url: `https://openlibrary.org${d.key}`,
        subtitle: d.author_name?.slice(0, 2).join(", "),
      }));
    } catch (err) {
      this.onWarn(`Open Library search failed: ${(err as Error).message}`);
      return [];
    }
  }
}
