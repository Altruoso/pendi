import type { MediaDetail, TrackedMedia } from "@pendi/types";
import { seriesCanAutoComplete } from "./backlog.js";

/**
 * The tracked-media count heal — the one rule for backfilling a row's
 * `meta.episodes` / `meta.runtimeMin` / `meta.releaseStatus` from provider
 * detail, shared by every door that reads or writes the watchlist (the API
 * controller's track + list, the on-device local-media mirror, and the chat
 * `track_media` tool), so no surface can drift. Search results often omit
 * counts that only a detail lookup carries (TMDB's /search never returns
 * `number_of_episodes`), and a count-less row silently drops out of the
 * backlog shelf, loses its "x/y" finish line, and starves a promoted
 * pursuit — this heal is why they recover. The run status rides the same
 * heal, so rows tracked before it existed gain it with no migration.
 */

/**
 * Does this row still miss what its kind needs? Shows want an episode count
 * and a run status, manga a chapter count (AniList folds chapters into
 * `episodes`), movies a runtime. A caught-up row on an open run re-checks
 * too: the run may since have ended (the status is what lets full coverage
 * complete the title) or grown a new season's episodes. Kinds with no detail
 * source (games heal HLTB hours on the pursuit surfaces; books/webtoons/
 * fiction have no detail API) never need it.
 */
export function needsMediaCountHeal(row: TrackedMedia): boolean {
  if (row.kind === "movie") return row.meta?.runtimeMin == null;
  if (row.kind === "tv" || row.kind === "anime" || row.kind === "manga") {
    if (row.meta?.episodes == null || row.meta.releaseStatus == null) {
      return true;
    }
    return (
      !seriesCanAutoComplete(row.meta) &&
      !row.completedAt &&
      row.watchedEpisodes.length >= row.meta.episodes
    );
  }
  return false;
}

/**
 * Merge a detail answer into a row's meta. Counts fill only what the row is
 * missing (a provider can answer runtime but not an unaired episode count) —
 * except while the run is open, when the provider's episode count may follow
 * a growing season. The run status is provider truth, never user data: adopt
 * it when absent and let an open run settle (ongoing → finished); a settled
 * status never flaps back. Null when nothing new, so callers skip the persist
 * instead of rewriting an unchanged row.
 */
export function mediaMetaFromDetail(
  row: TrackedMedia,
  detail: Pick<MediaDetail, "episodes" | "runtimeMin" | "releaseStatus">,
): TrackedMedia["meta"] | null {
  const adds: NonNullable<TrackedMedia["meta"]> = {};
  const openRun =
    row.meta?.releaseStatus != null && !seriesCanAutoComplete(row.meta);
  if (
    detail.episodes != null &&
    (row.meta?.episodes == null ||
      (openRun && detail.episodes !== row.meta.episodes))
  ) {
    adds.episodes = detail.episodes;
  }
  if (detail.runtimeMin != null && row.meta?.runtimeMin == null) {
    adds.runtimeMin = detail.runtimeMin;
  }
  if (
    detail.releaseStatus != null &&
    detail.releaseStatus !== row.meta?.releaseStatus &&
    (row.meta?.releaseStatus == null || openRun)
  ) {
    adds.releaseStatus = detail.releaseStatus;
  }
  if (!Object.keys(adds).length) return null;
  return { ...row.meta, ...adds };
}

/**
 * Backfill missing counts across a set of rows. `detail` is the runtime's
 * provider lookup (it answers null for providers/kinds without a detail API —
 * those rows pass through untouched) and `persist` writes the merged meta
 * (best-effort: a persist hiccup still returns the healed row for this read).
 */
export async function healTrackedCounts(
  rows: TrackedMedia[],
  detail: (
    provider: string,
    externalId: string,
    kind: TrackedMedia["kind"],
  ) => Promise<Pick<
    MediaDetail,
    "episodes" | "runtimeMin" | "releaseStatus"
  > | null>,
  persist: (
    row: TrackedMedia,
    meta: NonNullable<TrackedMedia["meta"]>,
  ) => Promise<unknown>,
): Promise<TrackedMedia[]> {
  return Promise.all(
    rows.map(async (row) => {
      if (!needsMediaCountHeal(row)) return row;
      const answer = await detail(row.provider, row.externalId, row.kind).catch(
        () => null,
      );
      if (!answer) return row;
      const meta = mediaMetaFromDetail(row, answer);
      if (!meta) return row;
      await persist(row, meta).catch(() => undefined);
      return { ...row, meta };
    }),
  );
}
