import type { MediaDetail, TrackedMedia } from "@pendi/types";

/**
 * The tracked-media count heal — the one rule for backfilling a row's
 * `meta.episodes` / `meta.runtimeMin` from provider detail, shared by every
 * door that reads or writes the watchlist (the API controller's track + list,
 * the on-device local-media mirror, and the chat `track_media` tool), so no
 * surface can drift. Search results often omit counts that only a detail
 * lookup carries (TMDB's /search never returns `number_of_episodes`), and a
 * count-less row silently drops out of the backlog shelf, loses its "x/y"
 * finish line, and starves a promoted pursuit — this heal is why they recover.
 */

/**
 * Does this row still miss the count its kind needs? Shows want an episode
 * count, manga a chapter count (AniList folds chapters into `episodes`),
 * movies a runtime. Kinds with no detail source (games heal HLTB hours on the
 * pursuit surfaces; books/webtoons/fiction have no detail API) never need it.
 */
export function needsMediaCountHeal(row: TrackedMedia): boolean {
  if (row.kind === "movie") return row.meta?.runtimeMin == null;
  if (row.kind === "tv" || row.kind === "anime" || row.kind === "manga") {
    return row.meta?.episodes == null;
  }
  return false;
}

/**
 * Merge a detail answer's counts into a row's meta — only fields the row is
 * missing and the detail actually has (a provider can answer runtime but not
 * an unaired episode count). Null when nothing new, so callers skip the
 * persist instead of rewriting an unchanged row.
 */
export function mediaMetaFromDetail(
  row: TrackedMedia,
  detail: Pick<MediaDetail, "episodes" | "runtimeMin">,
): TrackedMedia["meta"] | null {
  const adds: NonNullable<TrackedMedia["meta"]> = {};
  if (detail.episodes != null && row.meta?.episodes == null) {
    adds.episodes = detail.episodes;
  }
  if (detail.runtimeMin != null && row.meta?.runtimeMin == null) {
    adds.runtimeMin = detail.runtimeMin;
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
  ) => Promise<Pick<MediaDetail, "episodes" | "runtimeMin"> | null>,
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
