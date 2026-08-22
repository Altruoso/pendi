import type { MediaDetail, TrackedMedia } from "@pendi/types";
import { resolveWatchedPatch, seriesCanAutoComplete } from "./backlog.js";

/**
 * The tracked-media count heal — **the one rule** for backfilling a row's
 * `meta.episodes` / `meta.runtimeMin` / `meta.releaseStatus` from provider
 * detail, shared by every door that reads or writes the watchlist so no surface
 * can drift. Search results routinely omit counts only a detail lookup carries,
 * and a count-less row drops out of the backlog shelf (docs/WATCHING-TOGETHER.md).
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
 * Does this row still miss what its kind needs? Shows want an episode count and
 * a run status, manga a chapter count (AniList folds chapters into `episodes`),
 * movies a runtime. A caught-up row on an OPEN run re-checks too — the run may
 * have ended or grown a season since. Kinds with no detail source never need
 * it: games heal HLTB hours on the pursuit surfaces, and books/webtoons/fiction
 * have no detail API at all.
 */
export function needsMediaCountHeal(
  row: TrackedMedia,
  nowIso: string = new Date().toISOString(),
): boolean {
  if (row.kind === "movie") return row.meta?.runtimeMin == null;
  if (STATUS_KINDS.has(row.kind)) {
    // Counts heal eagerly; only the status probes are TTL-throttled.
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
 * Merge a detail answer into a row's meta. Counts fill only what is MISSING,
 * except while the run is open, when the provider's episode count may follow a
 * growing season. The run status is provider truth, never user data: adopt it
 * when absent and let an open run settle (ongoing → finished), but **a settled
 * status never flaps back**. Null when nothing is new, so a caller can skip the
 * persist rather than rewrite an unchanged row.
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
   * cover art a row is missing. **Strictly a piggyback** — the heal never
   * probes FOR art, so rows with settled counts keep their quiet reads and the
   * manual "Fetch cover" door covers them. https URLs only; a custom cover
   * (`coverItemId`) is display-precedent and untouched either way. The caller
   * persists the url (best-effort, like `persist`).
   */
  persistImage?: (row: TrackedMedia, imageUrl: string) => Promise<unknown>;
  /**
   * Called when the heal itself resolves a row's completion — a caught-up user
   * makes no further watch patch, so without this the shelf never resolves.
   * **Only ever fires on a genuine open-to-settled transition:** a status-null
   * fully-watched row is an explicit reopen, not a pending completion. The
   * caller persists the stamp (and keeps any linked pursuit in step).
   */
  complete?: (row: TrackedMedia) => Promise<unknown>;
}

/**
 * Backfill missing counts/status across a set of rows. `detail` may answer null
 * for a provider/kind with no detail API and those rows pass through untouched;
 * `persist` is best-effort, so a write hiccup still returns the healed row for
 * this read.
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
        // A failed probe still counts as a check, so an outage or 429 window
        // cannot re-walk every pending row on each read; the accepted cost is
        // that a run settling behind the outage is noticed one TTL later.
        // Count-less rows are skipped — the eager count heal ignores the stamp.
        if (stamp && row.meta?.episodes != null) {
          const meta = { ...row.meta, ...stamp };
          await persist(row, meta).catch(() => undefined);
          out[i] = { ...row, meta };
        }
        continue;
      }
      const merged = mediaMetaFromDetail(row, answer);
      // https-only, the same choke the track write enforces.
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
      if (!merged && !stamp) continue;
      const meta = { ...(merged ?? row.meta), ...(stamp ?? {}) };
      let healed: TrackedMedia = {
        ...row,
        ...(imageAdd ? { imageUrl: imageAdd } : {}),
        meta,
      };
      // A probe that learned no status has settled nothing, so both halves of
      // the transition are checked — see `complete`.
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
