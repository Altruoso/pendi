import type {
  MediaDetail,
  MediaRelease,
  MediaReleaseStatus,
  MediaSearchResult,
} from "@pendi/types";
import type { ProviderClientOptions, TmdbPort } from "./ports.js";

const BASE = "https://api.themoviedb.org/3";
const IMG = "https://image.tmdb.org/t/p/w342";
/** Poster size for the alternative-covers sheet (crisper than the list art). */
const IMG_POSTER = "https://image.tmdb.org/t/p/w500";

/** TMDB's dialect (already lowercased) → the normalized run state. A
 *  "returning series" is the open run; pre-air phases read as upcoming. */
const RELEASE_STATUS: Record<string, MediaReleaseStatus> = {
  "returning series": "ongoing",
  pilot: "ongoing",
  "in production": "upcoming",
  "post production": "upcoming",
  planned: "upcoming",
  rumored: "upcoming",
  ended: "finished",
  released: "finished",
  canceled: "cancelled",
};

export interface TmdbClientOptions extends ProviderClientOptions {
  apiKey?: string;
}

/** TMDB — movies & TV (incl. anime films/series) with poster art. Free key. */
export class TmdbClient implements TmdbPort {
  readonly id = "tmdb";
  private readonly fetch: typeof globalThis.fetch;
  private readonly onWarn: (msg: string) => void;
  private readonly key?: string;

  constructor(options: TmdbClientOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.onWarn = options.onWarn ?? (() => {});
    this.key = options.apiKey;
  }

  get available(): boolean {
    return !!this.key;
  }

  private async get<T>(
    path: string,
    params: Record<string, string> = {},
  ): Promise<T | null> {
    if (!this.key) return null;
    const qs = new URLSearchParams({ api_key: this.key, ...params });
    // One retry after a short pause: parallel fan-outs (batch title
    // resolution, release sync) can trip transient socket failures ("fetch
    // failed") or a momentary 429 — a single backoff turns those from silent
    // misses into hits instead of reading as "title not on TMDB".
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await this.fetch(`${BASE}${path}?${qs}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`TMDB ${res.status}`);
        return (await res.json()) as T;
      } catch (err) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        this.onWarn(`TMDB request failed: ${(err as Error).message}`);
        return null;
      }
    }
  }

  async search(
    query: string,
    kind: "movie" | "tv",
  ): Promise<MediaSearchResult[]> {
    type Hit = {
      id: number;
      title?: string;
      name?: string;
      poster_path?: string;
      release_date?: string;
      first_air_date?: string;
      overview?: string;
    };
    const data = await this.get<{ results: Hit[] }>(`/search/${kind}`, {
      query,
      include_adult: "false",
    });
    return (data?.results ?? []).slice(0, 8).map((h) => ({
      provider: this.id,
      externalId: String(h.id),
      kind,
      title: (kind === "movie" ? h.title : h.name) ?? `#${h.id}`,
      imageUrl: h.poster_path ? `${IMG}${h.poster_path}` : undefined,
      year:
        Number(
          (kind === "movie" ? h.release_date : h.first_air_date)?.slice(0, 4),
        ) || undefined,
      url: `https://www.themoviedb.org/${kind}/${h.id}`,
    }));
  }

  /** Rich title detail for the watchlist dialog. */
  async detail(
    externalId: string,
    kind: "movie" | "tv",
  ): Promise<MediaDetail | null> {
    const d = await this.get<{
      title?: string;
      name?: string;
      overview?: string;
      genres?: { name: string }[];
      status?: string;
      number_of_episodes?: number;
      episode_run_time?: number[];
      runtime?: number;
      poster_path?: string;
      backdrop_path?: string;
      release_date?: string;
      first_air_date?: string;
    }>(`/${kind}/${externalId}`);
    if (!d) return null;
    return {
      provider: this.id,
      externalId,
      kind,
      title: (kind === "movie" ? d.title : d.name) ?? `#${externalId}`,
      description: d.overview || undefined,
      imageUrl: d.poster_path ? `${IMG}${d.poster_path}` : undefined,
      bannerUrl: d.backdrop_path ? `${IMG}${d.backdrop_path}` : undefined,
      url: `https://www.themoviedb.org/${kind}/${externalId}`,
      year:
        Number(
          (kind === "movie" ? d.release_date : d.first_air_date)?.slice(0, 4),
        ) || undefined,
      status: d.status?.toLowerCase(),
      releaseStatus: d.status
        ? RELEASE_STATUS[d.status.toLowerCase()]
        : undefined,
      genres: (d.genres ?? []).map((g) => g.name),
      episodes: d.number_of_episodes,
      runtimeMin: d.episode_run_time?.[0] ?? d.runtime,
    };
  }

  /** Upcoming releases: a movie's release date / a show's next episode. */
  /** Alternative posters for one title via the /images endpoint (w500).
   *  English + language-neutral art only, so the sheet stays coherent. */
  async coverOptions(
    externalId: string,
    kind: "movie" | "tv",
  ): Promise<string[]> {
    const d = await this.get<{ posters?: { file_path?: string }[] }>(
      `/${kind}/${externalId}/images`,
      { include_image_language: "en,null" },
    );
    return (d?.posters ?? [])
      .map((x) => (x.file_path ? `${IMG_POSTER}${x.file_path}` : undefined))
      .filter((u): u is string => !!u);
  }

  async upcomingFor(
    items: { externalId: string; kind: "movie" | "tv" }[],
  ): Promise<MediaRelease[]> {
    const out: MediaRelease[] = [];
    const today = new Date().toISOString().slice(0, 10);
    for (const item of items) {
      if (item.kind === "movie") {
        const m = await this.get<{
          title?: string;
          release_date?: string;
          poster_path?: string;
        }>(`/movie/${item.externalId}`);
        if (m?.release_date && m.release_date >= today) {
          out.push({
            provider: this.id,
            externalId: item.externalId,
            kind: "movie",
            title: m.title ?? `#${item.externalId}`,
            label: "Release",
            releaseAt: `${m.release_date}T18:00:00Z`,
            url: `https://www.themoviedb.org/movie/${item.externalId}`,
            imageUrl: m.poster_path ? `${IMG}${m.poster_path}` : undefined,
          });
        }
      } else {
        const tv = await this.get<{
          name?: string;
          poster_path?: string;
          next_episode_to_air?: {
            air_date?: string;
            season_number?: number;
            episode_number?: number;
          } | null;
        }>(`/tv/${item.externalId}`);
        const next = tv?.next_episode_to_air;
        if (next?.air_date && next.air_date >= today) {
          out.push({
            provider: this.id,
            externalId: item.externalId,
            kind: "tv",
            title: tv?.name ?? `#${item.externalId}`,
            label: `S${next.season_number ?? "?"}E${next.episode_number ?? "?"}`,
            releaseAt: `${next.air_date}T18:00:00Z`,
            url: `https://www.themoviedb.org/tv/${item.externalId}`,
            imageUrl: tv?.poster_path ? `${IMG}${tv.poster_path}` : undefined,
          });
        }
      }
    }
    return out;
  }
}
