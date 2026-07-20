import type { MediaRelease, MediaSearchResult } from "@pendi/types";
import type { IgdbPort, ProviderClientOptions } from "./ports.js";

interface IgdbGame {
  id: number;
  name: string;
  url?: string;
  first_release_date?: number;
  cover?: { image_id?: string };
  genres?: { name: string }[];
}

export interface IgdbClientOptions extends ProviderClientOptions {
  clientId?: string;
  clientSecret?: string;
}

/**
 * IGDB (igdb.com) — game metadata + box art, free via a Twitch developer
 * application (client-credentials OAuth). No keys configured → provider
 * reports unavailable and the app degrades gracefully.
 */
export class IgdbClient implements IgdbPort {
  readonly id = "igdb";
  private readonly fetch: typeof globalThis.fetch;
  private readonly onWarn: (msg: string) => void;
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private token?: { value: string; expiresAt: number };

  constructor(options: IgdbClientOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.onWarn = options.onWarn ?? (() => {});
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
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
    const res = await this.fetch(url, { method: "POST" });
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
      const res = await this.fetch("https://api.igdb.com/v4/games", {
        method: "POST",
        headers: {
          "Client-ID": this.clientId!,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        body:
          `search "${query.replace(/"/g, "")}"; ` +
          `fields name,cover.image_id,first_release_date,url,genres.name; ` +
          `limit ${limit};`,
      });
      if (!res.ok) throw new Error(`IGDB ${res.status}`);
      const games = (await res.json()) as IgdbGame[];
      return games.map((g) => ({
        provider: this.id,
        externalId: String(g.id),
        kind: "game" as const,
        title: g.name,
        imageUrl: g.cover?.image_id
          ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg`
          : undefined,
        year: g.first_release_date
          ? new Date(g.first_release_date * 1000).getUTCFullYear()
          : undefined,
        url: g.url,
        subtitle: g.genres
          ?.map((x) => x.name)
          .slice(0, 3)
          .join(" · "),
      }));
    } catch (err) {
      this.onWarn(`IGDB search failed: ${(err as Error).message}`);
      return [];
    }
  }

  /** Alternative art for one game: its cover + supplementary artworks. */
  async coverOptions(externalId: string): Promise<string[]> {
    const id = Number(externalId);
    if (!this.available || !Number.isFinite(id)) return [];
    try {
      const token = await this.accessToken();
      const res = await this.fetch("https://api.igdb.com/v4/games", {
        method: "POST",
        headers: {
          "Client-ID": this.clientId!,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        body: `fields cover.image_id,artworks.image_id; where id = ${id};`,
      });
      if (!res.ok) throw new Error(`IGDB ${res.status}`);
      const games = (await res.json()) as {
        cover?: { image_id?: string };
        artworks?: { image_id?: string }[];
      }[];
      const g = games[0];
      const img = (imageId: string, size: string) =>
        `https://images.igdb.com/igdb/image/upload/${size}/${imageId}.jpg`;
      return [
        ...(g?.cover?.image_id ? [img(g.cover.image_id, "t_cover_big")] : []),
        ...(g?.artworks ?? [])
          .map((a) => a.image_id)
          .filter((x): x is string => !!x)
          .map((x) => img(x, "t_720p")),
      ];
    } catch (err) {
      this.onWarn(`IGDB covers failed: ${(err as Error).message}`);
      return [];
    }
  }

  /** Upcoming release dates for tracked games (launches, ports, DLC dates). */
  async upcomingFor(externalIds: string[]): Promise<MediaRelease[]> {
    if (!this.available || !externalIds.length) return [];
    const ids = externalIds.map(Number).filter(Number.isFinite);
    if (!ids.length) return [];
    try {
      const token = await this.accessToken();
      const now = Math.floor(Date.now() / 1000);
      const res = await this.fetch("https://api.igdb.com/v4/release_dates", {
        method: "POST",
        headers: {
          "Client-ID": this.clientId!,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        body:
          `fields date,human,game.id,game.name,game.url,game.cover.image_id; ` +
          `where game = (${ids.join(",")}) & date >= ${now}; sort date asc; limit 50;`,
      });
      if (!res.ok) throw new Error(`IGDB ${res.status}`);
      const rows = (await res.json()) as {
        date?: number;
        human?: string;
        game?: {
          id: number;
          name?: string;
          url?: string;
          cover?: { image_id?: string };
        };
      }[];
      const seen = new Set<string>();
      const out: MediaRelease[] = [];
      for (const r of rows) {
        if (!r.date || !r.game) continue;
        const key = `${r.game.id}:${r.date}`;
        if (seen.has(key)) continue; // multiple platforms, same day
        seen.add(key);
        out.push({
          provider: this.id,
          externalId: String(r.game.id),
          kind: "game",
          title: r.game.name ?? `#${r.game.id}`,
          label: r.human ? `Release (${r.human})` : "Release",
          releaseAt: new Date(r.date * 1000).toISOString(),
          url: r.game.url,
          imageUrl: r.game.cover?.image_id
            ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${r.game.cover.image_id}.jpg`
            : undefined,
        });
      }
      return out;
    } catch (err) {
      this.onWarn(`IGDB release lookup failed: ${(err as Error).message}`);
      return [];
    }
  }
}
