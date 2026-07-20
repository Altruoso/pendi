import type {
  MediaDetail,
  MediaRelease,
  MediaReleaseStatus,
  MediaSearchResult,
} from "@pendi/types";
import type { AnilistPort, ProviderClientOptions } from "./ports.js";

const GQL = "https://graphql.anilist.co";

interface AlMedia {
  id: number;
  title: { romaji?: string; english?: string };
  coverImage?: { large?: string };
  startDate?: { year?: number };
  episodes?: number;
  duration?: number;
  chapters?: number;
  siteUrl?: string;
  format?: string;
  status?: string;
}

/** AniList's dialect → the normalized run state. A hiatus is still an open
 *  run (more is coming, eventually), so it folds into `ongoing`. */
const RELEASE_STATUS: Record<string, MediaReleaseStatus> = {
  RELEASING: "ongoing",
  HIATUS: "ongoing",
  FINISHED: "finished",
  NOT_YET_RELEASED: "upcoming",
  CANCELLED: "cancelled",
};

/**
 * AniList — anime & manga metadata and *airing schedules*, free GraphQL with
 * no key. The airing schedule is what lets Pendi say "Ep 5 drops tonight —
 * here's a slot for it".
 */
export class AnilistClient implements AnilistPort {
  readonly id = "anilist";
  readonly available = true; // keyless
  private readonly fetch: typeof globalThis.fetch;
  private readonly onWarn: (msg: string) => void;

  constructor(options: ProviderClientOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.onWarn = options.onWarn ?? (() => {});
  }

  private async gql<T>(query: string, variables: object): Promise<T | null> {
    try {
      const res = await this.fetch(GQL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`AniList ${res.status}`);
      const body = (await res.json()) as { data?: T };
      return body.data ?? null;
    } catch (err) {
      this.onWarn(`AniList request failed: ${(err as Error).message}`);
      return null;
    }
  }

  /** Rich title detail for the watchlist dialog. */
  async detail(
    externalId: string,
    kind: "anime" | "manga",
  ): Promise<MediaDetail | null> {
    const data = await this.gql<{
      Media: AlMedia & {
        description?: string;
        genres?: string[];
        bannerImage?: string;
        coverImage?: { large?: string; extraLarge?: string };
      };
    }>(
      `query ($id: Int) {
        Media(id: $id) {
          id title { romaji english } description(asHtml: false)
          genres status episodes chapters duration siteUrl format
          startDate { year } coverImage { large extraLarge } bannerImage
        }
      }`,
      { id: Number(externalId) },
    );
    const m = data?.Media;
    if (!m) return null;
    return {
      provider: this.id,
      externalId,
      kind,
      title: m.title.english || m.title.romaji || `#${m.id}`,
      // AniList descriptions carry light HTML — flatten to plain text.
      description: m.description
        ?.replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .trim(),
      imageUrl: m.coverImage?.extraLarge ?? m.coverImage?.large ?? undefined,
      bannerUrl: m.bannerImage ?? undefined,
      url: m.siteUrl,
      year: m.startDate?.year,
      status: m.status?.toLowerCase().replace(/_/g, " "),
      releaseStatus: m.status ? RELEASE_STATUS[m.status] : undefined,
      genres: m.genres ?? [],
      episodes: m.episodes ?? m.chapters ?? undefined,
      runtimeMin: m.duration ?? undefined,
    };
  }

  /** Alternative cover art for one title: both cover sizes + the banner —
   *  AniList serves fully-qualified https CDN urls, so no assembly needed. */
  async coverOptions(externalId: string): Promise<string[]> {
    const data = await this.gql<{
      Media: {
        coverImage?: { large?: string; extraLarge?: string };
        bannerImage?: string;
      };
    }>(
      `query ($id: Int) {
        Media(id: $id) { coverImage { large extraLarge } bannerImage }
      }`,
      { id: Number(externalId) },
    );
    const m = data?.Media;
    return [
      m?.coverImage?.extraLarge,
      m?.coverImage?.large,
      m?.bannerImage,
    ].filter((u): u is string => !!u);
  }

  async search(
    query: string,
    kind: "anime" | "manga",
  ): Promise<MediaSearchResult[]> {
    const data = await this.gql<{ Page: { media: AlMedia[] } }>(
      `query ($q: String, $type: MediaType) {
        Page(perPage: 8) {
          media(search: $q, type: $type, sort: SEARCH_MATCH) {
            id title { romaji english } coverImage { large }
            startDate { year } episodes duration chapters siteUrl format status
          }
        }
      }`,
      { q: query, type: kind === "anime" ? "ANIME" : "MANGA" },
    );
    return (data?.Page.media ?? []).map((m) => ({
      provider: this.id,
      externalId: String(m.id),
      kind,
      title: m.title.english || m.title.romaji || `#${m.id}`,
      imageUrl: m.coverImage?.large,
      year: m.startDate?.year,
      url: m.siteUrl,
      subtitle: [m.format, m.episodes ? `${m.episodes} eps` : null]
        .filter(Boolean)
        .join(" · "),
      meta: {
        // AniList answers null for unaired counts — emit absent, not null.
        episodes: m.episodes ?? m.chapters ?? undefined,
        runtimeMin: m.duration ?? undefined,
        releaseStatus: m.status ? RELEASE_STATUS[m.status] : undefined,
      },
    }));
  }

  /** Upcoming airing episodes for tracked anime ids in [now, now + days]. */
  async upcomingEpisodes(
    externalIds: string[],
    days = 21,
  ): Promise<MediaRelease[]> {
    if (!externalIds.length) return [];
    const now = Math.floor(Date.now() / 1000);
    const data = await this.gql<{
      Page: {
        airingSchedules: {
          episode: number;
          airingAt: number;
          media: AlMedia;
        }[];
      };
    }>(
      `query ($ids: [Int], $from: Int, $to: Int) {
        Page(perPage: 50) {
          airingSchedules(mediaId_in: $ids, airingAt_greater: $from, airingAt_lesser: $to, sort: TIME) {
            episode airingAt
            media { id title { romaji english } coverImage { large } siteUrl }
          }
        }
      }`,
      {
        ids: externalIds.map(Number).filter(Number.isFinite),
        from: now - 6 * 3600, // include "earlier today"
        to: now + days * 86400,
      },
    );
    return (data?.Page.airingSchedules ?? []).map((s) => ({
      provider: this.id,
      externalId: String(s.media.id),
      kind: "anime" as const,
      title: s.media.title.english || s.media.title.romaji || `#${s.media.id}`,
      label: `Ep ${s.episode}`,
      releaseAt: new Date(s.airingAt * 1000).toISOString(),
      url: s.media.siteUrl,
      imageUrl: s.media.coverImage?.large,
    }));
  }
}
