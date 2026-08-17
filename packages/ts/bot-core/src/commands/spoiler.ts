// Where everybody is, minus what this reader has not asked to know.
//
// docs/WATCHING-TOGETHER.md states the surface rule the wire shape cannot
// enforce: **a member's position past the viewer's own is revealed on ask, not
// at rest.** The server sends the honest numbers to everyone who consented; the
// client decides when to say them out loud. This file is that decision for the
// bot, and it is the only place in the package that makes it.
//
// ── Why bot-core has its own copy of a rule app-core already implements ──────
//
// `pastViewer` lives in `packages/ts/app-core/src/lib/media-comparison-view.ts`
// and is deliberately NOT exported, for a reason worth repeating rather than
// working around: it is a two-sided reading, and a two-sided reading loose in a
// module is the seed of every "who is ahead" somebody would later have to find.
// Even were it exported, `@pendi/app-core` is a Svelte package — tiptap,
// gridstack, a UI kit — and nothing that ships to an npm bot is importing it.
//
// So this is a SECOND implementation of a rule that must never diverge, and
// pretending otherwise would be worse than saying it. What contains it:
//
//  - The clauses are enumerated in a test, all four, including the one an
//    earlier revision of the app's own docstring dropped (finishing is covered
//    independently of the numbers). A test that says "covered when theirs is
//    bigger" would pass against the broken version too.
//  - Everything downstream reads {@link GatedPosition} and nothing reads a raw
//    `MediaComparisonMemberProgress`, so a covered row carries no number for a
//    caller to print by accident.
//
// The right long-term home is beside `MediaComparisonMemberProgress` in
// `@pendi/types`, which both packages already depend on. That is a shared-file
// change and belongs to whoever next opens a foundation wave, not here — so it
// is tracked in
// [#221](https://github.com/Altruoso/pendi/issues/221) rather than left as a
// deferral in a comment. A comment is where an intention like this goes to rot;
// an issue is a thing somebody is handed. `docs/WATCHING-TOGETHER.md` filed its
// own mis-sorted-index defect as #207 for the same reason — and #207 has since
// been fixed, which is the argument rather than an aside: the deferral that got
// an issue number is the one that got done.
//
// ── Fail closed, three times ────────────────────────────────────────────────
//
// This feature already fails closed twice — `openToCompany` absent means no,
// and blocks fail closed — and the gate is the third. A reader the gate cannot
// LOCATE is covered from everything, never shown everything: a spoiler cannot
// be un-seen, and a lid costs one tap.

import type {
  MediaComparison,
  MediaComparisonMemberProgress,
  TrackedMedia,
} from "@pendi/types";
import { isComparisonParticipant } from "@pendi/types";

/**
 * Why a position is covered.
 *
 * **A fact about the VIEWER, not about the member whose row it sits on**, so it
 * is identical on every covered row in one rendering and discloses nothing
 * about anybody. It exists because the two cases need different words: "past
 * your spot" is meaningless said to somebody who has no spot.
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
 * enforcement.** A caller holding one cannot print a spoiler, cannot order by
 * it, and cannot fold it into a card spec that gets stored — because the value
 * is not in the object it was handed.
 *
 * `lastWatchedDay` survives covering. It is not a position and cannot spoil
 * one, and it is the whole of the warm reading the field exists for: whether
 * the two of you are both still going. Nothing may count the days since it.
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
       * The run's length, from THIS member's own row.
       *
       * Withheld unless the viewer asked, or already knows it from a point of
       * their own. It is a mild disclosure and WATCHING-TOGETHER.md names it as
       * one: learning that the thing you are four chapters into runs to exactly
       * twelve is a real fact about its shape, and it arrives from somebody
       * else's snapshot rather than from the catalog.
       *
       * Per member, and two members may honestly disagree — each row
       * snapshotted the catalog when it was added. A difference is not an error
       * and nothing here picks a winner.
       */
      total?: number;
      /**
       * **Only ever the viewer's own.** A completed state about another member
       * is the one thing this feature refuses to render at all: nothing is paid
       * out for finishing, and its mere presence tells a reader three episodes
       * in that the story is over and has an ending.
       */
      completedAt?: string;
      lastWatchedDay?: string;
    }
  | { covered: true; reason: CoverReason; lastWatchedDay?: string };

/**
 * Whether ONE member's position sits past the viewer's own.
 *
 * **Module-private, exactly as app-core keeps it, and for its reason**: the
 * moment it is callable from elsewhere it can be fed two members instead of a
 * member and the viewer, which is the leaderboard this feature refuses. It is
 * used here once, against the viewer's own point, and never against anyone
 * else's.
 *
 * The clauses, in order, and each is load-bearing:
 *
 *  1. **Finishing is covered independently of the numbers.** Somebody who is
 *     done has a `watched` and a `total` that between them say the run is over
 *     and how long it was, whatever their `furthest` happens to be. Dropping
 *     this clause leaves a finisher uncovered whenever their frontier sits at or
 *     below the viewer's — publishing the exact structural spoiler it exists to
 *     prevent.
 *  2. **A member who has marked nothing spoils nobody.**
 *  3. **A viewer who has marked nothing is spoiled by everybody.** `furthest` is
 *     absent in clauses 2 and 3 alike and the two absences mean opposite things,
 *     which is why they are two clauses rather than one comparison of
 *     possibly-undefined numbers.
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
 * The viewer's own playlist row read as a position.
 *
 * **This is what protects a WATCHER**, who is never in `progress` and may still
 * be three episodes in. Without it the one member who bound nothing would be the
 * one member shown everything.
 *
 * `furthest` is folded rather than spread into `Math.max(...)`: a
 * thousand-chapter manga is an ordinary playlist row, and spreading one into an
 * argument list is how that becomes a stack overflow on somebody's library.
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

/**
 * Whether the viewer has a place in this story at all — somebody the gate owes
 * protection even when nothing says where they are.
 *
 * An accepted PARTICIPANT is exactly that: they bound their own copy, so they
 * are watching this, and a `progress` payload that happens not to carry them
 * (it is per-viewer, and a read can be transient) must not become permission to
 * show them every frontier in the comparison.
 */
function viewerIsPlaced(c: MediaComparison, userId: string): boolean {
  const me = c.members.find((m) => m.user.id === userId);
  return !!me && me.status === "accepted" && isComparisonParticipant(me.kind);
}

/** What {@link gatePositions} needs to know about who is asking. */
export interface Viewer {
  /**
   * The viewer's Pendi user id, or ABSENT.
   *
   * **Absent is a real state and it fails closed.** `LinkResolution` carries no
   * `pendiUserId` on the device-authorization broker, which holds a plain user
   * session with no link row behind it. `/free` treats the same absence as
   * "generous when we don't know"; a spoiler gate cannot, because generous here
   * means showing a stranger's frontier to a reader we could not identify. With
   * no id, nobody is the viewer, so every position is covered.
   */
  userId?: string;
  /** The viewer's own playlist row for this title, when they have one. */
  own?: TrackedMedia;
  /**
   * Whether the playlist could be READ AT ALL.
   *
   * **"Found nothing" and "could not look" are different answers and the gate
   * treats them differently.** Somebody who genuinely does not track the title
   * has no place in this story and nothing here can spoil them, so they are
   * ungated. Somebody whose playlist read simply failed might be three episodes
   * in, and assuming otherwise would show a watcher every frontier in the
   * comparison because an unrelated request timed out.
   *
   * Required rather than defaulted, so a caller has to have an answer. A
   * default either way is a guess this file would be making on their behalf,
   * and one of the two directions is a leak.
   */
  ownKnown: boolean;
}

/**
 * Every member's position, gated, keyed by user id.
 *
 * **A Map, because the join is on `userId` and never by index.**
 * `comparison.members` carries everybody — watchers and pending invitees
 * included — while `progress` carries bound accepted participants alone, and
 * the two are sorted by `joinedAt` with DIFFERENT tiebreakers (members by
 * display name, progress by user id). Equal length proves nothing; a comparison
 * is BORN in a state where they differ. Handing callers a keyed lookup removes
 * the temptation entirely.
 *
 * A member with no entry in the returned map has no position at all — a
 * watcher, a pending invitee, a participant whose binding dangles, or somebody
 * this per-viewer payload did not carry. That is a third state and not an empty
 * second one: a row with none says nothing about numbers rather than saying
 * zero.
 *
 * @param revealed When true, the viewer has ASKED. Their own point still decides
 *   nothing — everything is simply shown. Never true for a card: a picture is
 *   entirely at rest, and a revealed one published to a channel would put
 *   another member's number in front of readers who never asked at all.
 */
export function gatePositions(
  c: MediaComparison,
  progress: readonly MediaComparisonMemberProgress[],
  viewer: Viewer,
  revealed = false,
): ReadonlyMap<string, GatedPosition> {
  const byUser = new Map(progress.map((p) => [p.userId, p]));
  const viewerId = viewer.userId;

  // Where the viewer is, in falling order of authority: what the comparison
  // says, then their own playlist row, then — for somebody who has a place in
  // this story that nothing can locate — the very start, which covers
  // everything. Only a reader with no place at all is ungated.
  const fromComparison = viewerId ? byUser.get(viewerId) : undefined;
  const known =
    fromComparison ?? (viewerId ? localPoint(viewerId, viewer.own) : undefined);
  // A place in the story even where nothing says where: an accepted
  // participant, or ANYBODY whose playlist we could not read — the second
  // because a failed lookup is not evidence of absence, and treating it as one
  // is how an unrelated outage uncovers every frontier for a watcher.
  const placed = viewerId
    ? viewerIsPlaced(c, viewerId) || (!fromComparison && !viewer.ownKnown)
    : false;
  const mine =
    known ?? (placed ? { userId: viewerId as string, watched: 0 } : undefined);
  const reason: CoverReason = known ? "past" : "unplaced";

  const out = new Map<string, GatedPosition>();
  // What the viewer already knows the run length to be, read off the SAME point
  // the frontier is read off — two rules in one function reading one absence in
  // opposite directions is how a withholding becomes a coin flip.
  const knowsTotal = mine?.total !== undefined;
  for (const p of progress) {
    const isViewer = p.userId === viewerId;
    // Asked for, or their own — either way the whole of it. An unidentified
    // reader owns no row, so this can never open one for them.
    const asked = isViewer || revealed;
    // An unidentified reader is covered from everything; an identified one is
    // covered from whatever sits past their own point. `mine` absent with an id
    // in hand is the one ungated case, and it is deliberate: somebody with no
    // place in this story at all — a watcher who does not have the title on
    // their own playlist — has nothing here to spoil.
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

/** Whether anything in a gated set is being held back — what decides whether the
 *  ask is worth offering at all. */
export function anyCovered(
  positions: ReadonlyMap<string, GatedPosition>,
): boolean {
  for (const p of positions.values()) if (p.covered) return true;
  return false;
}
