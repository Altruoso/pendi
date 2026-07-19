import type { MediaRelease, TrackedMedia } from "@pendi/types";

/** One series' catch-up state: aired episodes the user hasn't watched. */
export interface SeriesBacklog {
  trackedId: string;
  title: string;
  kind: TrackedMedia["kind"];
  /** Episode/chapter numbers that are out but unwatched, ascending. */
  unwatched: number[];
  /** Minutes per episode when known (provider metadata / kind default). */
  perEpisodeMin: number | null;
  /** unwatched.length × perEpisodeMin, when computable. */
  totalMin: number | null;
}

/**
 * Can full coverage of the known episode count mean "the series is finished"?
 * Only when no more episodes are coming: a finished or cancelled run, or no
 * status at all (legacy rows, and kinds with no airing dimension — movies,
 * games, books — keep their long-standing behavior). Fully covering an
 * ongoing or upcoming run is merely being caught up, never completion.
 */
export function seriesCanAutoComplete(meta: TrackedMedia["meta"]): boolean {
  const s = meta?.releaseStatus;
  return s == null || s === "finished" || s === "cancelled";
}

/**
 * The watchlist's shared write rule: dedupe+sort the watched set and resolve
 * `completedAt` — an explicit `completed` flag wins, full coverage of a known
 * episode count auto-completes (only once the run itself is over — a
 * caught-up airing show stays open), and un-watching after a completion
 * reopens. Reopening requires the watched set to actually SHRINK: marking
 * more episodes on a title someone completed mid-run must never quietly undo
 * their choice. The one source for every door that patches watch progress
 * (the API controller, the on-device manual path, and the chat tool), so
 * they can never drift.
 */
export function resolveWatchedPatch(
  row: Pick<TrackedMedia, "watchedEpisodes" | "completedAt" | "meta">,
  patch: { watchedEpisodes?: number[]; completed?: boolean },
  nowIso: string,
): { watchedEpisodes: number[]; completedAt: string | null } {
  const watched = patch.watchedEpisodes ?? row.watchedEpisodes ?? [];
  const watchedSet = new Set(watched);
  const shrank = (row.watchedEpisodes ?? []).some((n) => !watchedSet.has(n));
  const epCount = row.meta?.episodes ?? undefined;
  let completedAt: string | null;
  if (patch.completed === true) {
    completedAt = row.completedAt ?? nowIso;
  } else if (patch.completed === false) {
    completedAt = null;
  } else if (
    epCount &&
    watched.length >= epCount &&
    seriesCanAutoComplete(row.meta)
  ) {
    completedAt = row.completedAt ?? nowIso;
  } else if (epCount && watched.length < epCount && row.completedAt && shrank) {
    completedAt = null; // un-watching below full coverage reopens it
  } else {
    // Everything else keeps whatever stamp exists: full coverage of an open
    // run never auto-completes, and forward marks on a title completed
    // mid-run never reopen it.
    completedAt = row.completedAt ?? null;
  }
  return {
    watchedEpisodes: [...watchedSet].sort((a, b) => a - b),
    completedAt,
  };
}

const KIND_DEFAULT_MIN: Partial<Record<TrackedMedia["kind"], number>> = {
  anime: 24,
  tv: 40,
};

const epNumOf = (label: string): number | null => {
  const m = /(?:ep|episode|ch|chapter)\.?\s*#?(\d+)/i.exec(label);
  return m ? Number(m[1]) : null;
};

/**
 * Mirror of the watchlist's backlog inference: "aired" is the next upcoming
 * release minus one, else the highest already-released number we synced,
 * else the full episode count (finished shows). Completed items never
 * backlog.
 */
export function computeBacklog(
  tracked: TrackedMedia[],
  releases: MediaRelease[],
  nowIso: string,
): SeriesBacklog[] {
  const out: SeriesBacklog[] = [];
  for (const t of tracked) {
    if (t.completedAt) continue;
    const nums = (filter: (r: MediaRelease) => boolean) =>
      releases
        .filter(
          (r) =>
            r.provider === t.provider &&
            r.externalId === t.externalId &&
            filter(r),
        )
        .map((r) => epNumOf(r.label))
        .filter((n): n is number => n !== null);
    const future = nums((r) => r.releaseAt > nowIso);
    const past = nums((r) => r.releaseAt <= nowIso);
    const epCount = t.meta?.episodes ?? null;
    let aired: number;
    if (future.length) aired = Math.min(...future) - 1;
    else if (past.length) aired = Math.max(...past);
    else if (epCount) aired = epCount;
    else aired = 0;
    if (epCount) aired = Math.min(aired, epCount);
    const watched = new Set(t.watchedEpisodes);
    const unwatched: number[] = [];
    for (let n = 1; n <= aired; n++) if (!watched.has(n)) unwatched.push(n);
    if (!unwatched.length) continue;
    const perEpisodeMin =
      t.meta?.runtimeMin ?? KIND_DEFAULT_MIN[t.kind] ?? null;
    out.push({
      trackedId: t.id,
      title: t.title,
      kind: t.kind,
      unwatched,
      perEpisodeMin,
      totalMin: perEpisodeMin ? unwatched.length * perEpisodeMin : null,
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}
