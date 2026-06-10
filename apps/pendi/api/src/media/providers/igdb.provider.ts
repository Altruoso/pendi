import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaSearchResult } from '@pendi/types';

interface IgdbGame {
  id: number;
  name: string;
  url?: string;
  first_release_date?: number;
  cover?: { image_id?: string };
  genres?: { name: string }[];
}

/**
 * IGDB (igdb.com) — game metadata + box art, free via a Twitch developer
 * application (client-credentials OAuth). No keys configured → provider
 * reports unavailable and the app degrades gracefully.
 */
@Injectable()
export class IgdbProvider {
  readonly id = 'igdb';
  private readonly logger = new Logger(IgdbProvider.name);
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private token?: { value: string; expiresAt: number };

  constructor(config: ConfigService) {
    this.clientId = config.get<string>('TWITCH_CLIENT_ID');
    this.clientSecret = config.get<string>('TWITCH_CLIENT_SECRET');
  }

  get available(): boolean {
    return !!(this.clientId && this.clientSecret);
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) {
      return this.token.value;
    }
    const url =
      `https://id.twitch.tv/oauth2/token?client_id=${this.clientId}` +
      `&client_secret=${this.clientSecret}&grant_type=client_credentials`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) throw new Error(`Twitch token ${res.status}`);
    const body = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.token = {
      value: body.access_token,
      expiresAt: Date.now() + (body.expires_in - 60) * 1000,
    };
    return this.token.value;
  }

  /** Search games by name; returns normalized results with cover art. */
  async searchGames(query: string, limit = 8): Promise<MediaSearchResult[]> {
    if (!this.available) return [];
    try {
      const token = await this.accessToken();
      const res = await fetch('https://api.igdb.com/v4/games', {
        method: 'POST',
        headers: {
          'Client-ID': this.clientId!,
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        body:
          `search "${query.replace(/"/g, '')}"; ` +
          `fields name,cover.image_id,first_release_date,url,genres.name; ` +
          `limit ${limit};`,
      });
      if (!res.ok) throw new Error(`IGDB ${res.status}`);
      const games = (await res.json()) as IgdbGame[];
      return games.map((g) => ({
        provider: this.id,
        externalId: String(g.id),
        kind: 'game' as const,
        title: g.name,
        imageUrl: g.cover?.image_id
          ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg`
          : undefined,
        year: g.first_release_date
          ? new Date(g.first_release_date * 1000).getUTCFullYear()
          : undefined,
        url: g.url,
        subtitle: g.genres?.map((x) => x.name).slice(0, 3).join(' · '),
      }));
    } catch (err) {
      this.logger.warn(`IGDB search failed: ${(err as Error).message}`);
      return [];
    }
  }
}
