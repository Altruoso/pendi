import type {
  MediaRelease,
  MediaReleaseStatus,
  MediaSearchResult,
} from "@pendi/types";
import type { ProviderClientOptions, TvmazePort } from "./ports.js";

const BASE = "https://api.tvmaze.com";

/** TVmaze's dialect → the normalized run state. "To Be Determined" is a run
 *  whose future is open — treat it as ongoing, never as finished. Captured at
 *  search time: TVmaze has no detail port, so this is the one chance. */
const RELEASE_STATUS: Record<string, MediaReleaseStatus> = {
  Running: "ongoing",
  "To Be Determined": "ongoing",
  "In Development": "upcoming",
  Ended: "finished",
};

/** TVmaze — live-action TV, fully keyless (the "chill API" of the TV world:
 *  ~20 req/10s per IP, no registration). Always available, so it both fills
 *  the TV shelf on keyless deployments and backstops TMDB misses/outages. */
export class TvmazeClient implements TvmazePort {
  readonly id = "tvmaze";
  private readonly fetch: typeof globalThis.fetch;
  private readonly onWarn: (msg: string) => void;

  constructor(options: ProviderClientOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.onWarn = options.onWarn ?? (() => {});
  }

  get available(): boolean {
    return true;
  }

  private async get<T>(path: string): Promise<T | null> {
    // Same one-retry posture as the TMDB client: a transient socket failure
    // during a fan-out must not read back as "show doesn't exist".
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.fetch(`${BASE}${path}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`TVmaze ${res.status}`);
        return (await res.json()) as T;
      } catch (err) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        this.onWarn(`TVmaze request failed: ${(err as Error).message}`);
        return null;
      }
    }
  }

  async search(query: string): Promise<MediaSearchResult[]> {
    type Hit = {
      show: {
        id: number;
        name: string;
        premiered?: string | null;
        image?: { medium?: string; original?: string } | null;
        url?: string;
        genres?: string[];
        status?: string | null;
        network?: { name?: string } | null;
        webChannel?: { name?: string } | null;
      };
    };
    const data = await this.get<Hit[]>(
      `/search/shows?q=${encodeURIComponent(query)}`,
    );
    return (data ?? []).map(({ show }) => {
      const channel = show.network?.name ?? show.webChannel?.name;
      const subtitle = [channel, show.genres?.slice(0, 2).join(" · ")]
        .filter(Boolean)
        .join(" · ");
      return {
        provider: this.id,
        externalId: String(show.id),
        kind: "tv" as const,
        title: show.name,
        year: show.premiered ? Number(show.premiered.slice(0, 4)) : undefined,
        imageUrl: show.image?.medium ?? undefined,
        url: show.url,
        subtitle: subtitle || undefined,
        ...(show.status && RELEASE_STATUS[show.status]
          ? { meta: { releaseStatus: RELEASE_STATUS[show.status] } }
          : {}),
      };
    });
  }

  /** Next scheduled episode per tracked show — TVmaze embeds it on the show
   *  record, so this is one request per show (rate-limit friendly). */
  /** Alternative art for one show — TVmaze offers original + medium sizes. */
  async coverOptions(externalId: string): Promise<string[]> {
    const show = await this.get<{
      image?: { medium?: string; original?: string } | null;
    }>(`/shows/${encodeURIComponent(externalId)}`);
    return [show?.image?.original, show?.image?.medium].filter(
      (u): u is string => !!u,
    );
  }

  async upcomingFor(externalIds: string[]): Promise<MediaRelease[]> {
    const releases = await Promise.all(
      externalIds.map(async (id): Promise<MediaRelease | null> => {
        type Show = {
          name: string;
          url?: string;
          image?: { medium?: string } | null;
          _embedded?: {
            nextepisode?: {
              season?: number;
              number?: number;
              airstamp?: string | null;
            } | null;
          };
        };
        const show = await this.get<Show>(`/shows/${id}?embed=nextepisode`);
        const next = show?._embedded?.nextepisode;
        if (!show || !next?.airstamp) return null;
        const label =
          next.season != null && next.number != null
            ? `S${next.season}E${next.number}`
            : "Next episode";
        return {
          provider: this.id,
          externalId: id,
          kind: "tv" as const,
          title: show.name,
          label,
          releaseAt: new Date(next.airstamp).toISOString(),
          ...(show.url ? { url: show.url } : {}),
          ...(show.image?.medium ? { imageUrl: show.image.medium } : {}),
        };
      }),
    );
    return releases.filter((r): r is MediaRelease => r !== null);
  }
}
