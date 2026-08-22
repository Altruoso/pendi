// The four states a tracked title can be in, and how each is derived — the
// vocabulary `/playlist list` filters by.
//
// **"Caught up" is measured against the KNOWN total, not an aired count**, and
// the bot says so rather than implying a precision it does not have. The honest
// line is aired-vs-total, which `@pendi/engine`'s `computeBacklog` can compute
// by joining `getReleases()` and recovering episode numbers from a release's
// free-text label with a regex. Reimplementing that here would make this the
// SECOND author of what "aired" means, and two copies agree on the day they are
// written and drift from then on — showing up as somebody told they are caught
// up on a show with an episode already waiting.
//
// So `caught-up` means **every episode this row knows about is watched, and the
// title is not marked finished** — against `meta.episodes`, the provider's
// total captured at track time, which on an open run is only "what had been
// listed by then". Absent, there is nothing to be caught up against and the
// title stays `watching`. **That leans into the harmless error**: a five-of-
// twelve weekly show reads as `watching` and offers a `+1 ep` button that may
// have nothing to mark, which `markNextEpisode` answers by name. The opposite
// mistake tells somebody they are caught up while an episode sits unwatched.
//
// **The non-episodic kinds come from the PURSUIT the title was promoted into**,
// since `watchedEpisodes` says nothing about a game or a film:
// `pursuit.progress` carries `current`/`total` in the pursuit's own unit. A
// title nothing is counting is `not-started`, which is precisely true.
//
// **`completedAt` on the media row is the ONLY authority on `completed`**, even
// where a linked pursuit says `done`: a title that disagrees with itself across
// two rows is worse than one that is a little behind.

import type { Pursuit, TrackedMedia } from "@pendi/types";

/**
 * Where a tracked title stands.
 *
 * - `watching` — started, and there is still something to watch.
 * - `caught-up` — nothing to watch right now, and not finished either.
 * - `not-started` — nothing watched, nothing counted.
 * - `completed` — `completedAt` is set.
 *
 * Hyphenated because a person TYPES these (`status:not-started`) and they ride
 * in a button id: user-facing syntax before they are an identifier.
 */
export type MediaStatus =
  | "watching"
  | "caught-up"
  | "not-started"
  | "completed";

/** Every bucket. **The ORDER is load-bearing twice** — the empty state lists
 *  the other buckets in it, and `all` sorts by it, so a mixed page runs from
 *  what you are doing to what you have done. */
export const MEDIA_STATUSES = [
  "watching",
  "caught-up",
  "not-started",
  "completed",
] as const;

/** Kinds that advance one numbered unit at a time, and so can be counted from
 *  the media row alone. The rest — game, movie, book — are counted in TIME, by
 *  a pursuit. The fork the whole taxonomy turns on. */
export const EPISODIC = new Set<string>([
  "anime",
  "tv",
  "manga",
  "webtoon",
  "fiction",
]);

/**
 * Which bucket this title is in. `pursuit` is consulted only for the
 * NON-episodic kinds: the API mirrors watch progress onto a linked pursuit
 * server-side, so asking the mirror where `watchedEpisodes` is authoritative
 * asks the same question twice.
 *
 * **Pursuit STATUS is deliberately not read here.** A shelved game with twenty
 * hours on it has still been played, and reporting it untouched because
 * somebody set it aside is the bot forgetting on their behalf. Status gates the
 * log BUTTON instead (`itemVerb`, playlist.command.ts).
 */
export function classifyMedia(m: TrackedMedia, pursuit?: Pursuit): MediaStatus {
  if (m.completedAt) return "completed";

  if (EPISODIC.has(m.kind)) {
    if (m.watchedEpisodes.length === 0) return "not-started";
    const known = m.meta?.episodes;
    // Measured through {@link nextEpisode}, never by COUNTING the array: `[5,
    // 6, 7]` against a known twelve has three marks and seven episodes still
    // unwatched, so `length >= known` over-claims on a gap and again on a
    // duplicate like `[1, 1, 2]`. "Is there a next one" is the question the
    // `+1` button answers too, so badge and button cannot disagree.
    return known != null && known > 0 && nextEpisode(m) > known
      ? "caught-up"
      : "watching";
  }

  if (pursuit) {
    const { current, total } = pursuit.progress;
    if (total != null && total > 0 && current >= total) return "caught-up";
    if (current > 0) return "watching";
  }
  return "not-started";
}

/** Index the pursuits by the media row each points at. Built from EVERY pursuit
 *  rather than the active ones, for the reason {@link classifyMedia} gives:
 *  progress that happened, happened. */
export function pursuitsByMedia(pursuits: Pursuit[]): Map<string, Pursuit> {
  const out = new Map<string, Pursuit>();
  for (const p of pursuits) {
    if (!p.mediaId) continue;
    const seen = out.get(p.mediaId);
    // The FULLEST wins, not the first: promote dedupes by media id as a
    // read-then-write with no unique index, and `createPursuit` accepts a
    // `mediaId` without checking at all, so two rows for one title are
    // reachable. Taking the smaller reports twenty logged hours as none.
    if (!seen || p.progress.current > seen.progress.current) {
      out.set(p.mediaId, p);
    }
  }
  return out;
}

/** The lowest episode number not already marked, so a gap left by watching out
 *  of order is offered again rather than skipped — and so "is this caught up"
 *  and "what does `+1` do next" are one function rather than two. */
export function nextEpisode(m: Pick<TrackedMedia, "watchedEpisodes">): number {
  const seen = new Set(m.watchedEpisodes);
  let n = 1;
  while (seen.has(n)) n++;
  return n;
}

/** How many titles sit in each bucket. Every bucket is present, empty ones
 *  included, so a caller can ask without checking. */
export function countByStatus(
  items: TrackedMedia[],
  pursuits: Map<string, Pursuit>,
): Record<MediaStatus, number> {
  const counts: Record<MediaStatus, number> = {
    watching: 0,
    "caught-up": 0,
    "not-started": 0,
    completed: 0,
  };
  for (const m of items) counts[classifyMedia(m, pursuits.get(m.id))]++;
  return counts;
}

/** Rank for sorting — the {@link MEDIA_STATUSES} order. */
export function statusRank(s: MediaStatus): number {
  return MEDIA_STATUSES.indexOf(s);
}
