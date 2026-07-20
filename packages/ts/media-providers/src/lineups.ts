import { AnilistClient } from "./anilist.js";
import { OpenLibraryClient } from "./openlibrary.js";
import type {
  AnilistPort,
  IgdbPort,
  MediaProviders,
  OpenLibraryPort,
  ProviderClientOptions,
  TmdbPort,
  TvmazePort,
} from "./ports.js";
import { TvmazeClient } from "./tvmaze.js";

/**
 * Split lineups for the hosted hybrid search: the browser runs the keyless
 * slice on the user's own IP (per-user rate-limit buckets instead of one
 * server bucket), the server keeps the keyed slice (whose secrets can't ship
 * to a client). Dark ports keep `searchMedia`'s shape without answering.
 */

const DARK_ANILIST: AnilistPort = {
  id: "anilist",
  available: false,
  search: async () => [],
  detail: async () => null,
  upcomingEpisodes: async () => [],
  coverOptions: async () => [],
};
const DARK_TVMAZE: TvmazePort = {
  id: "tvmaze",
  available: false,
  search: async () => [],
  upcomingFor: async () => [],
  coverOptions: async () => [],
};
const DARK_OPENLIBRARY: OpenLibraryPort = {
  id: "openlibrary",
  available: false,
  search: async () => [],
  coverOptions: async () => [],
};
const DARK_TMDB: TmdbPort = {
  id: "tmdb",
  available: false,
  search: async () => [],
  detail: async () => null,
  upcomingFor: async () => [],
  coverOptions: async () => [],
};
const DARK_IGDB: IgdbPort = {
  id: "igdb",
  available: false,
  searchGames: async () => [],
  upcomingFor: async () => [],
  coverOptions: async () => [],
};

/** The zero-key slice a BROWSER can run: AniList, TVmaze, Open Library — all
 *  CORS-open. TMDB/IGDB stay dark (server secrets); HLTB isn't browser-reachable. */
export function keylessLineup(
  options: ProviderClientOptions = {},
): MediaProviders {
  return {
    anilist: new AnilistClient(options),
    tvmaze: new TvmazeClient(options),
    openLibrary: new OpenLibraryClient(options),
    tmdb: DARK_TMDB,
    igdb: DARK_IGDB,
    hltb: { stats: async () => null },
  };
}

/** The complement: a full lineup with its keyless providers masked dark, for
 *  the server half of the hybrid (TMDB/IGDB/HLTB only). */
export function keyedOnlyLineup(full: MediaProviders): MediaProviders {
  return {
    ...full,
    anilist: DARK_ANILIST,
    tvmaze: DARK_TVMAZE,
    openLibrary: DARK_OPENLIBRARY,
  };
}

/** A full lineup with its KEYED providers masked dark — the server-side
 *  fallback when a delegated lookup times out (keyed half already ran). */
export function keylessOnlyLineup(full: MediaProviders): MediaProviders {
  return {
    ...full,
    tmdb: DARK_TMDB,
    igdb: DARK_IGDB,
    hltb: { stats: async () => null },
  };
}
