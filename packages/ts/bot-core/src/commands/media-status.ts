// The four states a tracked title can be in, and how each one is derived.
//
// `/playlist list` used to draw every row it had — "Not started yet", "0 of
// 12", "19 of 19", "Finished ✓" and a game with no affordance at all, stacked
// into one message. A shelf of a thousand finished shows would have been a
// thousand cards, and not one of them was the thing the person opened the
// command to do. So the list filters now, and this file is the vocabulary it
// filters by.
//
// ── Why "caught up" is measured against the KNOWN total ─────────────────────
//
// The honest line between "caught up" and "finished" is aired-vs-total: a
// weekly show with five of twelve aired and five watched has nothing left this
// week and is nowhere near finished. Pendi can compute that — `computeBacklog`
// in `@pendi/engine` joins `getReleases()` against the row and recovers each
// episode number from a release's free-text `label` with a regex.
//
// **This package deliberately does not, and says so rather than implying a
// precision it doesn't have.** Two reasons, and the second is the real one:
//
// - `bot-core` does not depend on `@pendi/engine`, and `getReleases()` would be
//   a third round trip on a command that already makes two.
// - Reimplementing that regex here would make this the SECOND author of what
//   "aired" means. Two copies agree on the day they are written and drift from
//   then on, and a disagreement between them shows up as a person being told
//   they are caught up on a show with an episode already waiting.
//
// So `caught-up` here means **every episode this row knows about is watched,
// and the title is not marked finished** — measured against `meta.episodes`,
// which is the provider's total captured at track time and, on a run that is
// still open, only "what had been listed by then". Where that number is absent
// there is nothing to be caught up against, and the title stays `watching`.
//
// The error that leans into is the harmless one. A weekly show five-of-twelve
// watched reads as `watching` rather than `caught-up`, which offers a "+1 ep"
// button that may have nothing to mark yet — and `markNextEpisode` already
// answers that warmly, by name. The opposite mistake would be telling somebody
// they are caught up while an episode sits there unwatched, which is the bot
// being confidently wrong about the one thing they asked it.
//
// ── What the non-episodic kinds map onto ────────────────────────────────────
//
// A game, a film and a book have no numbered units, so `watchedEpisodes` says
// nothing about them and their four states have to come from somewhere else.
// They come from the PURSUIT the title was promoted into, which is where Pendi
// counts time at all: `Pursuit.mediaId` points back at the row, and
// `pursuit.progress` carries `current`/`total` in the pursuit's own unit —
// hours for a game, and whatever `promoteMediaToPursuit` derived otherwise.
//
// A title nothing is counting is `not-started`, which is precisely true: no
// hours are recorded against it. That is an observation and not a judgement,
// and the list says in one line how to start counting.
//
// `completedAt` on the media row stays the ONLY authority on `completed`, even
// where a linked pursuit says `done`. One fact, one record — a title that
// disagrees with itself across two rows is worse than one that is a little
// behind.

import type { Pursuit, TrackedMedia } from "@pendi/types";

/**
 * Where a tracked title stands, in the words the developer asked for.
 *
 * - `watching` — started, and there is still something to watch.
 * - `caught-up` — nothing to watch right now, and not finished either.
 * - `not-started` — nothing watched, nothing counted.
 * - `completed` — `completedAt` is set.
 *
 * Hyphenated rather than camelCased because these values are typed by a person
 * (`/playlist list status:not-started`) and read off a button id, so they are
 * user-facing syntax before they are an identifier.
 */
export type MediaStatus =
  | "watching"
  | "caught-up"
  | "not-started"
  | "completed";

/**
 * Every bucket, in the order a person cares about them.
 *
 * The order is load-bearing twice: it is the order the empty state lists the
 * other buckets in, and the order `all` sorts by — so a mixed page runs from
 * what you are doing to what you have done, rather than alphabetically through
 * an enum.
 */
export const MEDIA_STATUSES = [
  "watching",
  "caught-up",
  "not-started",
  "completed",
] as const;

/**
 * Kinds that advance one numbered unit at a time, and so can be counted from
 * the media row alone.
 *
 * The rest — game, movie, book — are counted in time, by a pursuit. This is the
 * same set `+1 ep` was always drawn for; it lives here now because it is the
 * fork the whole taxonomy turns on rather than a detail of one button.
 */
export const EPISODIC = new Set<string>([
  "anime",
  "tv",
  "manga",
  "webtoon",
  "fiction",
]);

/**
 * Which bucket this title is in.
 *
 * `pursuit` is the one linked to this row (`Pursuit.mediaId === m.id`), when
 * there is one — see {@link pursuitsByMedia}. It is only consulted for the
 * non-episodic kinds: where `watchedEpisodes` is authoritative it stays
 * authoritative, because the API mirrors watch progress onto a linked pursuit
 * server-side and asking the mirror would be asking the same question twice.
 *
 * Pursuit STATUS is deliberately not read here. A shelved game with twenty
 * hours on it has still been played, and reporting it as untouched because
 * somebody set it aside would be the bot forgetting on their behalf. Status
 * gates the log BUTTON instead, where it belongs — see `itemVerb` in
 * playlist.command.ts, which draws one only for a pursuit `/progress` can
 * actually resolve.
 */
export function classifyMedia(m: TrackedMedia, pursuit?: Pursuit): MediaStatus {
  if (m.completedAt) return "completed";

  if (EPISODIC.has(m.kind)) {
    if (m.watchedEpisodes.length === 0) return "not-started";
    const known = m.meta?.episodes;
    // See the header: `known` is the total this row was told about, never an
    // aired count. Absent means nothing to be caught up against.
    //
    // Measured through {@link nextEpisode} rather than by counting the array,
    // because a COUNT answers a different question than the one being asked. A
    // row holding `[5, 6, 7]` against a known twelve has three marks and seven
    // episodes still unwatched, and `length >= known` would call that caught up
    // in both directions the header promises never to be wrong in — over-
    // claiming on a gap, and over-claiming again on a duplicate like `[1, 1,
    // 2]`. "Is there a next one" is the actual question, and it is the same
    // question the `+1` button answers, so the badge and the button cannot
    // disagree.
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

/**
 * Index the pursuits that came back by the media row each one points at.
 *
 * A Map because the alternative is a linear scan per title, and the carousel
 * classifies the WHOLE shelf on every render in order to count the buckets.
 *
 * Built from every pursuit rather than the active ones alone, for the reason
 * {@link classifyMedia} gives: progress that happened, happened.
 */
export function pursuitsByMedia(pursuits: Pursuit[]): Map<string, Pursuit> {
  const out = new Map<string, Pursuit>();
  for (const p of pursuits) {
    if (!p.mediaId) continue;
    const seen = out.get(p.mediaId);
    // The FULLEST one wins, not the first. Promote dedupes by media id, but it
    // is a read-then-write with no unique index behind it and `createPursuit`
    // accepts a `mediaId` without checking at all — so two rows for one title
    // are reachable, and arrival order is not something this map should be
    // deciding a person's progress by. Taking the smaller would report twenty
    // logged hours as none, which is the same "forgetting on their behalf"
    // {@link classifyMedia} refuses to do about a shelved pursuit.
    if (!seen || p.progress.current > seen.progress.current) {
      out.set(p.mediaId, p);
    }
  }
  return out;
}

/**
 * The lowest episode number not already marked.
 *
 * So a gap left by watching out of order is offered again rather than skipped
 * past — and so "is this title caught up" and "what does `+1` do next" are
 * answered by one function instead of two that can disagree.
 */
export function nextEpisode(m: Pick<TrackedMedia, "watchedEpisodes">): number {
  const seen = new Set(m.watchedEpisodes);
  let n = 1;
  while (seen.has(n)) n++;
  return n;
}

/** How many titles sit in each bucket. Every bucket is present, including the
 *  empty ones, so a caller can ask without checking. */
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

/** Rank for sorting — the {@link MEDIA_STATUSES} order, so an `all` page runs
 *  from what you are doing to what you have done. */
export function statusRank(s: MediaStatus): number {
  return MEDIA_STATUSES.indexOf(s);
}
