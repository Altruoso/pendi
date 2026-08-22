// Where everybody is, minus what this reader has not asked to know — the bot's
// only implementation of docs/WATCHING-TOGETHER.md's surface rule, which the
// wire shape cannot enforce: **a member's position past the viewer's own is
// revealed on ask, not at rest.**
//
// **This is a SECOND implementation of a rule that must never diverge.**
// app-core's `pastViewer` is deliberately not exported (a two-sided reading
// loose in a module is the seed of every "who is ahead"), and `@pendi/app-core`
// is a Svelte package nothing shipping to an npm bot would import. What
// contains the duplication: all four clauses are enumerated in a test, and
// everything downstream reads {@link GatedPosition} rather than a raw
// `MediaComparisonMemberProgress`, so a covered row carries no number to print
// by accident. Moving it beside `MediaComparisonMemberProgress` in
// `@pendi/types` is a foundation-wave change, tracked in
// [#221](https://github.com/Altruoso/pendi/issues/221).
//
// **Fail closed, three times.** `openToCompany` absent means no, blocks fail
// closed, and the gate is the third: a reader the gate cannot LOCATE is covered
// from everything, never shown everything. A spoiler cannot be un-seen, and a
// lid costs one tap.

import type {
  MediaComparison,
  MediaComparisonMemberProgress,
  TrackedMedia,
} from "@pendi/types";
import { isComparisonParticipant } from "@pendi/types";

/**
 * Why a position is covered. **A fact about the VIEWER, not about the member
 * whose row it sits on**, so it is identical on every covered row in one
 * rendering and discloses nothing about anybody.
 *
 *  - `past` — the viewer's own point is known and this member is beyond it.
 *  - `unplaced` — the viewer has a place in this story but nothing says where,
 *    so the gate assumes the very start and covers everything.
 */
export type CoverReason = "past" | "unplaced";

/**
 * Where one member is, as this viewer is allowed to know it.
 *
 * **A covered position carries no numbers at all, and that emptiness is the
 * enforcement**: a caller holding one cannot print a spoiler, order by it, or
 * fold it into a stored card spec, because the value is not in the object.
 *
 * `lastWatchedDay` survives covering — it is not a position and cannot spoil
 * one. **Nothing may count the days since it.**
 */
export type GatedPosition =
  | {
      covered: false;
      /** Whether this is the viewer's own row. */
      isViewer: boolean;
      watched: number;
      /** ABSENT means they have marked nothing — deliberately never 0, because
       *  0 is a real part number in some numbering. */
      furthest?: number;
      /**
       * The run's length, from THIS member's own row — withheld unless the
       * viewer asked or already knows it from a point of their own. A mild
       * disclosure WATCHING-TOGETHER.md names as one: that the thing you are
       * four chapters into runs to exactly twelve is a real fact about its
       * shape, arriving from somebody else's snapshot rather than the catalog.
       *
       * Per member, and two members may honestly DISAGREE — each row
       * snapshotted the catalog when it was added.
       */
      total?: number;
      /** **Only ever the viewer's own.** A completed state about another member
       *  is the one thing this feature refuses to render at all: its mere
       *  presence tells a reader three episodes in that the story has an
       *  ending. */
      completedAt?: string;
      lastWatchedDay?: string;
    }
  | { covered: true; reason: CoverReason; lastWatchedDay?: string };

/**
 * Whether ONE member's position sits past the viewer's own.
 *
 * **Module-private, exactly as app-core keeps it**: callable from elsewhere it
 * can be fed two MEMBERS instead of a member and the viewer, which is the
 * leaderboard this feature refuses.
 *
 * The clauses, in order, each load-bearing:
 *
 *  1. **Finishing is covered independently of the numbers.** A finisher's
 *     `watched` and `total` between them say the run is over and how long it
 *     was, whatever their `furthest` is — so dropping this leaves them
 *     uncovered whenever their frontier sits at or below the viewer's.
 *  2. **A member who has marked nothing spoils nobody.**
 *  3. **A viewer who has marked nothing is spoiled by everybody.** `furthest`
 *     is absent in 2 and 3 alike and the two absences mean OPPOSITE things,
 *     which is why they are two clauses and not one comparison.
 *  4. Otherwise, strictly beyond.
 */
function pastViewer(
  theirs: MediaComparisonMemberProgress,
  mine: MediaComparisonMemberProgress,
): boolean {
  if (theirs.completedAt !== undefined && mine.completedAt === undefined)
    return true;
  if (theirs.furthest === undefined) return false;
  if (mine.furthest === undefined) return true;
  return theirs.furthest > mine.furthest;
}

/**
 * The viewer's own playlist row read as a position. **This is what protects a
 * WATCHER**, who is never in `progress` and may still be three episodes in —
 * without it the one member who bound nothing is the one shown everything.
 *
 * `furthest` is FOLDED rather than spread into `Math.max(...)`: a
 * thousand-chapter manga is an ordinary playlist row, and spreading one into an
 * argument list is a stack overflow on somebody's library.
 */
function localPoint(
  userId: string,
  row: TrackedMedia | undefined,
): MediaComparisonMemberProgress | undefined {
  if (!row) return undefined;
  let furthest: number | undefined;
  for (const n of row.watchedEpisodes) {
    if (furthest === undefined || n > furthest) furthest = n;
  }
  const total = row.meta?.episodes;
  return {
    userId,
    watched: row.watchedEpisodes.length,
    ...(furthest !== undefined ? { furthest } : {}),
    ...(typeof total === "number" && total > 0 ? { total } : {}),
    ...(row.completedAt ? { completedAt: row.completedAt } : {}),
  };
}

/** Whether the viewer has a place in this story at all — somebody the gate owes
 *  protection even when nothing says WHERE they are. An accepted participant
 *  bound their own copy, so a `progress` payload that happens not to carry them
 *  must not become permission to show them every frontier. */
function viewerIsPlaced(c: MediaComparison, userId: string): boolean {
  const me = c.members.find((m) => m.user.id === userId);
  return !!me && me.status === "accepted" && isComparisonParticipant(me.kind);
}

/** What {@link gatePositions} needs to know about who is asking. */
export interface Viewer {
  /** The viewer's Pendi user id, or ABSENT. **Absent is a real state and it
   *  fails closed** — the device-authorization broker holds a plain user
   *  session with no link row, so `LinkResolution` carries no `pendiUserId`.
   *  `/free` reads the same absence as "generous when we don't know"; a spoiler
   *  gate cannot, so with no id nobody is the viewer and everything is
   *  covered. */
  userId?: string;
  /** The viewer's own playlist row for this title, when they have one. */
  own?: TrackedMedia;
  /**
   * Whether the playlist could be READ AT ALL. **"Found nothing" and "could not
   * look" are different answers**: somebody who genuinely does not track the
   * title has no place in this story and is ungated, while somebody whose read
   * failed might be three episodes in — and assuming otherwise uncovers every
   * frontier because an unrelated request timed out.
   *
   * Required rather than defaulted: a default either way is a guess made on the
   * caller's behalf, and one of the two directions is a leak.
   */
  ownKnown: boolean;
}

/**
 * Every member's position, gated, keyed by user id.
 *
 * **A Map, because the join is on `userId` and never by index.**
 * `comparison.members` carries everybody while `progress` carries bound
 * accepted participants alone, and the two sort by `joinedAt` with DIFFERENT
 * tiebreakers — members by display name, progress by user id. Equal length
 * proves nothing, and a comparison is BORN in a state where they differ.
 *
 * A member with no entry has no position at all — a watcher, a pending invitee,
 * a dangling binding, or somebody this per-viewer payload did not carry. A
 * third state, not an empty second one.
 *
 * @param revealed The viewer has ASKED, so everything is shown. **Never true
 *   for a card**: a picture is entirely at rest, and a revealed one published
 *   to a channel puts another member's number in front of readers who never
 *   asked.
 */
export function gatePositions(
  c: MediaComparison,
  progress: readonly MediaComparisonMemberProgress[],
  viewer: Viewer,
  revealed = false,
): ReadonlyMap<string, GatedPosition> {
  const byUser = new Map(progress.map((p) => [p.userId, p]));
  const viewerId = viewer.userId;

  // Where the viewer is, in falling order of authority: the comparison, their
  // own playlist row, then the very START for somebody with a place nothing can
  // locate. Only a reader with no place at all is ungated.
  const fromComparison = viewerId ? byUser.get(viewerId) : undefined;
  const known =
    fromComparison ?? (viewerId ? localPoint(viewerId, viewer.own) : undefined);
  // A place even where nothing says where: an accepted participant, or anybody
  // whose playlist we could not READ — a failed lookup is not evidence of
  // absence, and treating it as one uncovers every frontier for a watcher.
  const placed = viewerId
    ? viewerIsPlaced(c, viewerId) || (!fromComparison && !viewer.ownKnown)
    : false;
  const mine =
    known ?? (placed ? { userId: viewerId as string, watched: 0 } : undefined);
  const reason: CoverReason = known ? "past" : "unplaced";

  const out = new Map<string, GatedPosition>();
  // Read off the SAME point the frontier is: two rules reading one absence in
  // opposite directions is how a withholding becomes a coin flip.
  const knowsTotal = mine?.total !== undefined;
  for (const p of progress) {
    const isViewer = p.userId === viewerId;
    // Asked for, or their own. An unidentified reader owns no row, so this can
    // never open one for them.
    const asked = isViewer || revealed;
    // `mine` absent WITH an id in hand is the one ungated case, deliberately:
    // somebody with no place in this story at all has nothing here to spoil.
    if (!asked && (!viewerId || (mine !== undefined && pastViewer(p, mine)))) {
      out.set(p.userId, {
        covered: true,
        // `known` is undefined whenever `viewerId` is, so this is already
        // "unplaced" on that path — no second branch needed to say so.
        reason,
        ...(p.lastWatchedDay ? { lastWatchedDay: p.lastWatchedDay } : {}),
      });
      continue;
    }
    out.set(p.userId, {
      covered: false,
      isViewer,
      watched: p.watched,
      ...(p.furthest !== undefined ? { furthest: p.furthest } : {}),
      ...((asked || knowsTotal) && p.total !== undefined
        ? { total: p.total }
        : {}),
      // Never anybody else's — see the field's own note.
      ...(isViewer && p.completedAt ? { completedAt: p.completedAt } : {}),
      ...(p.lastWatchedDay ? { lastWatchedDay: p.lastWatchedDay } : {}),
    });
  }
  return out;
}

/** Whether anything in a gated set is being held back — what decides whether
 *  the ask is worth offering at all. */
export function anyCovered(
  positions: ReadonlyMap<string, GatedPosition>,
): boolean {
  for (const p of positions.values()) if (p.covered) return true;
  return false;
}
