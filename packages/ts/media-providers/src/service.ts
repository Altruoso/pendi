/**
 * The provider fan-out — moved verbatim from the server's `MediaService` and
 * `ReleaseSyncService` so hosted and on-device local mode run byte-identical
 * search/detail/release logic. The provider lineup is passed in (structural
 * ports), so the server hands its `@Injectable` wrappers and local mode hands
 * the shared clients — same code path either way.
 */
import type {
  MediaDetail,
  MediaKind,
  MediaRelease,
  MediaSearchResponse,
  MediaSearchResult,
  TrackedMedia,
} from "@pendi/types";
import type { MediaProviders } from "./ports.js";

/**
 * Unified media search over the free-first provider lineup: AniList
 * (anime/manga, keyless), TMDB (movies/TV, free key), IGDB (games, free
 * Twitch creds, + HowLongToBeat enrichment), Open Library (books, keyless).
 * Webtoons/serial fiction are tracked via their per-title RSS feeds instead.
 * Each provider self-reports availability; absent keys just narrow the lineup.
 */
export async function searchMedia(
  providers: MediaProviders,
  query: string,
  kind?: MediaKind,
): Promise<MediaSearchResponse> {
  const { anilist, tmdb, openLibrary, igdb, hltb, tvmaze } = providers;
  const providerIds: string[] = [];
  const jobs: Promise<MediaSearchResult[]>[] = [];
  const want = (k: MediaKind) => !kind || kind === k;

  if ((want("anime") || want("manga")) && anilist.available) {
    providerIds.push(anilist.id);
    if (want("anime")) jobs.push(anilist.search(query, "anime"));
    if (want("manga")) jobs.push(anilist.search(query, "manga"));
  }
  if ((want("movie") || want("tv")) && tmdb.available) {
    providerIds.push(tmdb.id);
    if (want("movie")) jobs.push(tmdb.search(query, "movie"));
    if (want("tv")) jobs.push(tmdb.search(query, "tv"));
  }
  // The keyless TV backstop runs ALONGSIDE TMDB (union coverage — a title one
  // source lacks still lands), and carries the TV shelf when no TMDB key is
  // set. Near-duplicates collapse below, preferring TMDB's richer records.
  // (No keyless movie backstop exists: Apple killed iTunes movie search.)
  if (want("tv") && tvmaze.available) {
    providerIds.push(tvmaze.id);
    jobs.push(tvmaze.search(query));
  }
  if ((want("book") || want("fiction")) && openLibrary.available) {
    providerIds.push(openLibrary.id);
    jobs.push(openLibrary.search(query));
  }
  if (want("game") && igdb.available) {
    providerIds.push(igdb.id);
    jobs.push(
      igdb.searchGames(query).then(async (games) =>
        Promise.all(
          games.map(async (g, i) => {
            if (i >= 3) return g;
            // Full HLTB pace map (main / extras / 100%) — the AI uses it
            // to convert story positions into hours against a finish line.
            const stats = await hltb.stats(g.title);
            return stats
              ? {
                  ...g,
                  meta: {
                    ...g.meta,
                    hltbMainHours: stats.mainHours ?? undefined,
                    hltbMainExtraHours: stats.mainExtraHours ?? undefined,
                    hltbCompletionistHours:
                      stats.completionistHours ?? undefined,
                  },
                }
              : g;
          }),
        ),
      ),
    );
  }

  const settled = await Promise.all(jobs);
  const perJobCap = kind ? 8 : 5;
  const flat = settled.flatMap((r) => r.slice(0, perJobCap));
  return {
    results: dedupeSearchResults(flat),
    providers: [...new Set(providerIds)],
  };
}

/**
 * Cross-provider dedupe: TMDB + the keyless backstop both finding "Bridgerton
 * (2020)" must not render twice. Order encodes preference (queue the richer
 * source first), so first-seen wins. Exported for the hosted hybrid path,
 * which merges a server-side (keyed) and a browser-side (keyless) result set.
 */
export function dedupeSearchResults(
  results: MediaSearchResult[],
): MediaSearchResult[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    const key = `${r.kind}:${r.title.trim().toLowerCase()}:${r.year ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Provider-backed rich detail; null when the provider can't answer. */
export async function mediaDetail(
  providers: MediaProviders,
  provider: string,
  externalId: string,
  kind: MediaKind,
): Promise<MediaDetail | null> {
  if (provider === "anilist" && (kind === "anime" || kind === "manga")) {
    return providers.anilist.detail(externalId, kind);
  }
  if (provider === "tmdb" && (kind === "movie" || kind === "tv")) {
    return providers.tmdb.detail(externalId, kind);
  }
  return null; // igdb/openlibrary/rss items fall back to the tracked row
}

/** How many alternative covers the pick sheet offers at most. */
export const COVER_OPTIONS_MAX = 12;

/**
 * Alternative cover images for one item, from its own source — poster
 * variants, banners, artworks — normalized to a deduped list of bare https
 * urls (capped at {@link COVER_OPTIONS_MAX}). Every provider with imagery
 * participates; a provider without the capability (or a dark/keyless port)
 * answers [] and the pick sheet simply skips its section.
 */
export async function coverOptions(
  providers: MediaProviders,
  provider: string,
  externalId: string,
  kind: MediaKind,
): Promise<string[]> {
  const fetchOptions = async (): Promise<string[]> => {
    if (provider === "anilist" && (kind === "anime" || kind === "manga")) {
      return providers.anilist.coverOptions(externalId);
    }
    if (provider === "tmdb" && (kind === "movie" || kind === "tv")) {
      return providers.tmdb.coverOptions(externalId, kind);
    }
    if (provider === "igdb" && kind === "game") {
      return providers.igdb.coverOptions(externalId);
    }
    if (provider === "openlibrary" && kind === "book") {
      return providers.openLibrary.coverOptions(externalId);
    }
    if (provider === "tvmaze" && kind === "tv") {
      return providers.tvmaze.coverOptions(externalId);
    }
    return [];
  };
  // The way back to the source's CURRENT DEFAULT rides along as the first
  // option: once an alternative is picked, `imageUrl` is occupied, so the
  // heal / "Fetch cover" doors can never restore the default — the grid must
  // always contain it. detail() answers null for providers without that API;
  // their own option lists already lead with the primary art.
  const [defaultArt, urls] = await Promise.all([
    mediaDetail(providers, provider, externalId, kind)
      .then((d) => d?.imageUrl ?? undefined)
      .catch(() => undefined),
    fetchOptions().catch(() => [] as string[]),
  ]);
  // Dedupe by the image itself (the canonical trailing file name), not the
  // full url — the same poster at two CDN sizes is one choice, and the ring
  // in the picker compares the same way.
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of [...(defaultArt ? [defaultArt] : []), ...urls]) {
    if (!u.startsWith("https://")) continue;
    const c = coverImageKey(u);
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(u);
  }
  return out.slice(0, COVER_OPTIONS_MAX);
}

/** The canonical identity of a cover url — its trailing file name, so the
 *  same image at different CDN sizes (TMDB w342/w500, AniList large/xl)
 *  compares equal. Shared with the picker's current-selection ring. */
export function coverImageKey(url: string): string {
  const path = url.split("?")[0];
  return path.split("/").pop() || path;
}

/**
 * Fetch upcoming releases for a set of tracked media: AniList airing
 * schedules (anime), TMDB next-episodes & movie dates, IGDB game release
 * dates. Webtoons/serial fiction arrive as per-title RSS feeds instead.
 */
export async function fetchReleases(
  providers: Pick<MediaProviders, "anilist" | "tmdb" | "igdb" | "tvmaze">,
  tracked: TrackedMedia[],
): Promise<MediaRelease[]> {
  const { anilist, tmdb, igdb, tvmaze } = providers;
  const animeIds = tracked
    .filter((t) => t.provider === "anilist" && t.kind === "anime")
    .map((t) => t.externalId);
  const tmdbItems = tracked
    .filter(
      (t): t is TrackedMedia & { kind: "movie" | "tv" } =>
        t.provider === "tmdb" && (t.kind === "movie" || t.kind === "tv"),
    )
    .map((t) => ({ externalId: t.externalId, kind: t.kind }));
  const gameIds = tracked
    .filter((t) => t.provider === "igdb")
    .map((t) => t.externalId);
  // Shows tracked from the keyless TV shelf get episode alerts from TVmaze's
  // own schedule.
  const tvmazeIds = tracked
    .filter((t) => t.provider === "tvmaze")
    .map((t) => t.externalId);

  const [anime, screen, games, shows] = await Promise.all([
    anilist.upcomingEpisodes(animeIds),
    tmdb.available ? tmdb.upcomingFor(tmdbItems) : [],
    igdb.upcomingFor(gameIds),
    tvmazeIds.length ? tvmaze.upcomingFor(tvmazeIds) : [],
  ]);
  return [...anime, ...screen, ...games, ...shows];
}
