import type { MediaDetail, TrackedMedia } from "@pendi/types";
import { resolveWatchedPatch, seriesCanAutoComplete } from "./backlog.js";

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

/** Kinds whose detail source can answer a run status. */
const STATUS_KINDS = new Set<TrackedMedia["kind"]>(["tv", "anime", "manga"]);

/** How long a probed run status stays fresh. Open runs re-check no more than
 *  this often, and a probe that changed nothing still counts as a check. */
export const STATUS_RECHECK_TTL_MS = 12 * 60 * 60 * 1000;

/** How many provider detail lookups a single heal pass runs at once — a
 *  legacy shelf must not burst-fan into a provider's rate limit. */
export const HEAL_CONCURRENCY = 4;

const statusFresh = (meta: TrackedMedia["meta"], nowIso: string): boolean => {
  const at = meta?.statusCheckedAt;
  return (
    at != null && Date.parse(nowIso) - Date.parse(at) < STATUS_RECHECK_TTL_MS
  );
};

/**
 * Does this row still miss what its kind needs? Shows want an episode count
 * and a run status, manga a chapter count (AniList folds chapters into
 * `episodes`), movies a runtime. A caught-up row on an open run re-checks
 * too — the run may since have ended (the status is what lets full coverage
 * complete the title) or grown a new season's episodes — but no more often
 * than the status TTL, and a probe is recorded even when it changes nothing.
 * Kinds with no detail source (games heal HLTB hours on the pursuit
 * surfaces; books/webtoons/fiction have no detail API) never need it.
 */
export function needsMediaCountHeal(
  row: TrackedMedia,
  nowIso: string = new Date().toISOString(),
): boolean {
  if (row.kind === "movie") return row.meta?.runtimeMin == null;
  if (STATUS_KINDS.has(row.kind)) {
    // The count heal keeps its long-standing eagerness; the status probes
    // are the TTL-throttled ones.
    if (row.meta?.episodes == null) return true;
    if (row.meta.releaseStatus == null) return !statusFresh(row.meta, nowIso);
    return (
      !seriesCanAutoComplete(row.meta) &&
      !row.completedAt &&
      row.watchedEpisodes.length >= row.meta.episodes &&
      !statusFresh(row.meta, nowIso)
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

export interface HealTrackedOptions {
  /** Injectable clock for the status TTL + settle stamps (tests). */
  nowIso?: string;
  /**
   * Called when a probe that already happened for counts/status ALSO carries
   * cover art a row is missing (`imageUrl == null`): search results sometimes
   * omit the poster that only detail carries, and an art-less row renders as
   * a bare tile on every shelf. Strictly a piggyback — the heal never probes
   * FOR art, so rows with settled counts keep their quiet reads (the manual
   * "Fetch cover" door covers them). https URLs only; a custom cover
   * (`coverItemId`) is display-precedent and untouched either way. The caller
   * persists the url (best-effort, like `persist`).
   */
  persistImage?: (row: TrackedMedia, imageUrl: string) => Promise<unknown>;
  /**
   * Called when the heal itself resolves a row's completion: a KNOWN open
   * run settled under full watched coverage, so the shared watched rule
   * stamped `completedAt` on the row this callback receives. A caught-up
   * user makes no further patch, so without this the shelf never resolves.
   * Never fires without that open-to-settled transition — a status-null
   * fully-watched row is an explicit reopen, not a pending completion.
   * The caller persists the stamp (and keeps any linked pursuit in step).
   */
  complete?: (row: TrackedMedia) => Promise<unknown>;
}

/**
 * Backfill missing counts/status across a set of rows. `detail` is the
 * runtime's provider lookup (it answers null for providers/kinds without a
 * detail API — those rows pass through untouched) and `persist` writes the
 * merged meta (best-effort: a persist hiccup still returns the healed row
 * for this read). Lookups run through a small worker pool, never an
 * unbounded fan-out.
 */
export async function healTrackedCounts(
  rows: TrackedMedia[],
  detail: (
    provider: string,
    externalId: string,
    kind: TrackedMedia["kind"],
  ) => Promise<Pick<
    MediaDetail,
    "episodes" | "runtimeMin" | "releaseStatus" | "imageUrl"
  > | null>,
  persist: (
    row: TrackedMedia,
    meta: NonNullable<TrackedMedia["meta"]>,
  ) => Promise<unknown>,
  options: HealTrackedOptions = {},
): Promise<TrackedMedia[]> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const out = [...rows];
  const jobs = rows
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => needsMediaCountHeal(row, nowIso));
  const worker = async (): Promise<void> => {
    for (;;) {
      const job = jobs.shift();
      if (!job) return;
      const { row, i } = job;
      const answer = await detail(row.provider, row.externalId, row.kind).catch(
        () => null,
      );
      const stamp = STATUS_KINDS.has(row.kind)
        ? { statusCheckedAt: nowIso }
        : null;
      if (!answer) {
        // A failed/unanswerable probe still counts as a check: an outage or
        // 429 window must not re-walk every pending row through the pool on
        // each read. Accepted staleness: a run that settles behind the
        // outage is noticed one TTL later. Count-less rows are skipped —
        // their eager count heal ignores the stamp, so writing one would be
        // churn without throttle.
        if (stamp && row.meta?.episodes != null) {
          const meta = { ...row.meta, ...stamp };
          await persist(row, meta).catch(() => undefined);
          out[i] = { ...row, meta };
        }
        continue;
      }
      const merged = mediaMetaFromDetail(row, answer);
      // Piggyback: the probe already paid for itself — if it carries art the
      // row is missing, adopt it (https-only, the same choke the track write
      // enforces). Never fires a probe of its own; see `persistImage`.
      const imageAdd =
        options.persistImage &&
        row.imageUrl == null &&
        answer.imageUrl?.startsWith("https://")
          ? answer.imageUrl
          : undefined;
      if (imageAdd) {
        await options.persistImage?.(row, imageAdd).catch(() => undefined);
        out[i] = { ...out[i], imageUrl: imageAdd };
      }
      // Record the probe even when it changed nothing, so open-run re-checks
      // are TTL-throttled instead of firing on every read.
      if (!merged && !stamp) continue;
      const meta = { ...(merged ?? row.meta), ...(stamp ?? {}) };
      let healed: TrackedMedia = {
        ...row,
        ...(imageAdd ? { imageUrl: imageAdd } : {}),
        meta,
      };
      // The run settled while the user was already fully caught up: resolve
      // the completion right here via the shared watched rule — no further
      // watch patch is coming to trigger it. ONLY a genuine open-to-settled
      // transition may do this: a status-null row that is fully watched yet
      // un-completed is almost certainly an explicit user reopen (the write
      // rule would have auto-completed it otherwise), and a probe that never
      // learned a status has settled nothing — a background read must not
      // override either.
      const wasOpen =
        row.meta?.releaseStatus === "ongoing" ||
        row.meta?.releaseStatus === "upcoming";
      const nowSettled =
        healed.meta?.releaseStatus != null &&
        seriesCanAutoComplete(healed.meta);
      if (
        options.complete &&
        wasOpen &&
        nowSettled &&
        healed.completedAt == null &&
        healed.meta?.episodes != null &&
        healed.watchedEpisodes.length >= healed.meta.episodes
      ) {
        const resolved = resolveWatchedPatch(healed, {}, nowIso);
        if (resolved.completedAt) {
          healed = { ...healed, completedAt: resolved.completedAt };
        }
      }
      await persist(row, meta).catch(() => undefined);
      if (options.complete && healed.completedAt && row.completedAt == null) {
        await options.complete(healed).catch(() => undefined);
      }
      out[i] = healed;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(HEAL_CONCURRENCY, jobs.length) }, worker),
  );
  return out;
}
