import { Injectable, Logger } from '@nestjs/common';
import type { MediaRelease, MediaSearchResult } from '@pendi/types';

const GQL = 'https://graphql.anilist.co';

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
}

/**
 * AniList — anime & manga metadata and *airing schedules*, free GraphQL with
 * no key. The airing schedule is what lets Pendi say "Ep 5 drops tonight —
 * here's a slot for it".
 */
@Injectable()
export class AnilistProvider {
  readonly id = 'anilist';
  readonly available = true; // keyless
  private readonly logger = new Logger(AnilistProvider.name);

  private async gql<T>(query: string, variables: object): Promise<T | null> {
    try {
      const res = await fetch(GQL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`AniList ${res.status}`);
      const body = (await res.json()) as { data?: T };
      return body.data ?? null;
    } catch (err) {
      this.logger.warn(`AniList request failed: ${(err as Error).message}`);
      return null;
    }
  }

  async search(
    query: string,
    kind: 'anime' | 'manga',
  ): Promise<MediaSearchResult[]> {
    const data = await this.gql<{ Page: { media: AlMedia[] } }>(
      `query ($q: String, $type: MediaType) {
        Page(perPage: 8) {
          media(search: $q, type: $type, sort: SEARCH_MATCH) {
            id title { romaji english } coverImage { large }
            startDate { year } episodes duration chapters siteUrl format
          }
        }
      }`,
      { q: query, type: kind === 'anime' ? 'ANIME' : 'MANGA' },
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
        .join(' · '),
      meta: {
        // AniList answers null for unaired counts — emit absent, not null.
        episodes: m.episodes ?? m.chapters ?? undefined,
        runtimeMin: m.duration ?? undefined,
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
      kind: 'anime' as const,
      title: s.media.title.english || s.media.title.romaji || `#${s.media.id}`,
      label: `Ep ${s.episode}`,
      releaseAt: new Date(s.airingAt * 1000).toISOString(),
      url: s.media.siteUrl,
      imageUrl: s.media.coverImage?.large,
    }));
  }
}
