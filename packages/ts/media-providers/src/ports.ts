/**
 * Structural provider ports the fan-out functions (`searchMedia`,
 * `mediaDetail`, `fetchReleases`) accept. Both the shared clients in this
 * package AND the server's thin `@Injectable` wrappers satisfy these by shape,
 * so the hosted path can delegate here without exposing the concrete client
 * classes (whose private members would otherwise break structural assignment).
 */
import type {
  MediaDetail,
  MediaRelease,
  MediaSearchResult,
} from "@pendi/types";

export interface AnilistPort {
  readonly id: string;
  readonly available: boolean;
  search(query: string, kind: "anime" | "manga"): Promise<MediaSearchResult[]>;
  detail(
    externalId: string,
    kind: "anime" | "manga",
  ): Promise<MediaDetail | null>;
  upcomingEpisodes(
    externalIds: string[],
    days?: number,
  ): Promise<MediaRelease[]>;
}

export interface TmdbPort {
  readonly id: string;
  readonly available: boolean;
  search(query: string, kind: "movie" | "tv"): Promise<MediaSearchResult[]>;
  detail(externalId: string, kind: "movie" | "tv"): Promise<MediaDetail | null>;
  upcomingFor(
    items: { externalId: string; kind: "movie" | "tv" }[],
  ): Promise<MediaRelease[]>;
}

export interface OpenLibraryPort {
  readonly id: string;
  readonly available: boolean;
  search(query: string): Promise<MediaSearchResult[]>;
}

export interface IgdbPort {
  readonly id: string;
  readonly available: boolean;
  searchGames(query: string, limit?: number): Promise<MediaSearchResult[]>;
  upcomingFor(externalIds: string[]): Promise<MediaRelease[]>;
}

export interface HltbPort {
  stats(title: string): Promise<{
    mainHours: number | null;
    mainExtraHours: number | null;
    completionistHours: number | null;
  } | null>;
}

/** TVmaze — keyless live-action TV (search + next-episode schedule). */
export interface TvmazePort {
  readonly id: string;
  readonly available: boolean;
  search(query: string): Promise<MediaSearchResult[]>;
  upcomingFor(externalIds: string[]): Promise<MediaRelease[]>;
}

/** The full provider lineup the fan-out functions read. */
export interface MediaProviders {
  anilist: AnilistPort;
  tmdb: TmdbPort;
  openLibrary: OpenLibraryPort;
  igdb: IgdbPort;
  hltb: HltbPort;
  tvmaze: TvmazePort;
}

/** Common client options: an injectable fetch (defaults to `globalThis.fetch`)
 *  and an optional warn callback (replaces the server's Nest `Logger`). */
export interface ProviderClientOptions {
  fetch?: typeof globalThis.fetch;
  onWarn?: (msg: string) => void;
}
