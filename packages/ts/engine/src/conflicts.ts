/**
 * Conflict DETECTION — naming a clash the day cannot settle by itself. This pass
 * repairs nothing and touches no block; docs/SCHEDULING.md ("A clash Pendi
 * cannot settle is surfaced, never repaired") owns both kinds and the reasoning.
 *
 * **Every rule here is written to MISS rather than over-report.** Guessing a
 * duplicate wrong folds two real meetings into one and deletes an appointment,
 * which is far worse than leaving a redundant block on the timeline.
 *
 * **Frame: WAKE-UNFOLDED minutes**, shared with `resolve-day.ts`, `projects.ts`
 * and `time.ts`'s `overlaps` — a night owl's 00:30 is 1470, not 30. Folding back
 * to clock minutes before emitting is lossy in a way no bound catches:
 * 23:00→00:30 against 23:45→01:00 overlaps on [1425, 1470], which folds to a
 * range ending before it begins. The renderer folds for display; data stays
 * whole.
 */
import type { PlanBlock, PlanConflict, PlanConflictKind } from "@pendi/types";
import { isValidConflictSpan, planConflictId } from "@pendi/types";
import { isFixedBlock } from "./resolve-day.js";
import { minutesOfISO, overlaps } from "./time.js";

/** Upper bound `PlanConflict` accepts: `unfold` adds at most 1440 to a value at
 *  most 1439, so no single day's placement can exceed it. */
const MAX_CONFLICT_MIN = 2879;

/** Sørensen–Dice floor over normalized word sets, high on purpose: at 0.85 a
 *  four-word title tolerates one differing word and a three-word title none, so
 *  "Design review" vs "Design sync" (0.5) stay two meetings. */
const DUPLICATE_TITLE_SIMILARITY = 0.85;

/** Fraction of EACH event the overlap must cover — two different things brushing
 *  past each other at the edges are not duplicates however alike they read. */
const DUPLICATE_MIN_OVERLAP_FRACTION = 0.5;

export interface ConflictPassOptions {
  /** `awakeWindow`'s `unfold` for this day. **Required, never defaulted** — the
   *  frame is the profile's, and a detector quietly assuming midnight-to-
   *  midnight would invert every night owl's evening. */
  unfold: (m: number) => number;
  /** Uids the user pinned today by moving or resizing them. **Must be the same
   *  set `resolveDayConflicts` was given**, or the two passes disagree about
   *  what Pendi is allowed to move. */
  pinnedUids?: ReadonlySet<string>;
  /** Is this uid an imported-calendar block? Injected rather than imported from
   *  schedule.ts, which owns the prefix AND calls this pass, so importing it
   *  back would close a module cycle. Absent ⇒ nothing counts as imported and
   *  the duplicate check finds nothing. */
  isExternal?: (uid: string) => boolean;
  /**
   * `PlanConflict.id`s the user answered `distinct` — "those two imported events
   * are NOT the same meeting".
   *
   * **A pair listed here skips the duplicate check and falls THROUGH to the
   * double-booked one.** The duplicate question suppresses the double-booking
   * for its pair, so without this, answering `distinct` would leave Pendi silent
   * about two genuinely different meetings sitting on the same minutes — which
   * is precisely what this pass exists to surface.
   */
  distinctPairs?: ReadonlySet<string>;
}

interface Span {
  block: PlanBlock;
  /** Unfolded start, inclusive. */
  s: number;
  /** Unfolded end, exclusive. */
  e: number;
}

/** Words of a title, for comparison: case, accents, punctuation and emoji all
 *  dropped. Unicode-aware, so a non-Latin title yields words rather than
 *  collapsing to nothing. */
const titleWords = (t: string): string[] =>
  t
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

/** Do two imported titles read like the same meeting? See
 *  {@link DUPLICATE_TITLE_SIMILARITY}. */
export function titlesLookAlike(a: string, b: string): boolean {
  const wa = new Set(titleWords(a));
  const wb = new Set(titleWords(b));
  if (wa.size === 0 || wb.size === 0) return false;
  let shared = 0;
  let substantial = false;
  for (const w of wa) {
    if (!wb.has(w)) continue;
    shared++;
    // At least one shared word must carry meaning, or "A" and "A" — or two
    // titles sharing only "in" — score a perfect 1.0.
    if (w.length >= 3) substantial = true;
  }
  if (!substantial) return false;
  return (2 * shared) / (wa.size + wb.size) >= DUPLICATE_TITLE_SIMILARITY;
}

const sourceIdsOf = (b: PlanBlock): Set<string> =>
  new Set((b.origin?.sources ?? []).map((s) => s.id));

/** Stable key for an unordered pair of uids. */
const pairKey = (a: string, b: string): string =>
  a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;

/** Is `inner` nested INSIDE `outer` rather than fighting it? Strictly shorter
 *  and fully covered, the same rule `computeBalance` uses — two blocks sharing a
 *  span EXACTLY are two things booked at the same time, not container and
 *  contents. */
const encloses = (outer: Span, inner: Span): boolean =>
  outer.s <= inner.s &&
  inner.e <= outer.e &&
  inner.e - inner.s < outer.e - outer.s;

/** The day's unresolvable clashes, sorted by when they start. **An empty array
 *  means the pass ran and found nothing** — a different statement from
 *  `GeneratedDayPlan.conflicts` being absent, which means it did not run. */
export function detectPlanConflicts(
  blocks: PlanBlock[],
  opts: ConflictPassOptions,
): PlanConflict[] {
  const pinned = opts.pinnedUids ?? new Set<string>();
  const isExternal = opts.isExternal ?? (() => false);
  const distinct = opts.distinctPairs ?? new Set<string>();

  const spans: Span[] = [];
  for (const block of blocks) {
    // A conflict id is a PERSISTED decision key built from uids: a block with no
    // uid could never have its answer recalled, and every such block would share
    // one key.
    if (!block.uid) continue;
    const s = opts.unfold(minutesOfISO(block.start));
    const e = opts.unfold(minutesOfISO(block.end));
    // Inverted is reachable, not defensive: `unfold` sends a pre-wake start to
    // tomorrow, so a block straddling the wake time reads backwards, and that is
    // an artefact of the frame rather than a clash.
    if (e <= s) continue;
    if (s < 0 || e > MAX_CONFLICT_MIN) continue;
    spans.push({ block, s, e });
  }

  const out: PlanConflict[] = [];
  const emitted = new Set<string>();
  const emit = (
    kind: PlanConflictKind,
    a: Span,
    b: Span,
    start: number,
    end: number,
  ): void => {
    const blockUids = [a.block.uid, b.block.uid].sort();
    const conflict: PlanConflict = {
      id: planConflictId(kind, blockUids),
      kind,
      blockUids,
      overlapStartMin: start,
      overlapEndMin: end,
    };
    // Unreachable by construction (`overlaps` already guaranteed end > start),
    // held anyway: a span ending before it begins renders as nothing and reads
    // as a UI bug three layers from here.
    if (!isValidConflictSpan(conflict)) return;
    if (emitted.has(conflict.id)) return;
    emitted.add(conflict.id);
    out.push(conflict);
  };

  // Before double_booked: "are these the same meeting?" subsumes "these two
  // clash", so a pair flagged as possibly-one-meeting must not be flagged twice.
  const duplicatePairs = new Set<string>();
  const external = spans.filter((sp) => isExternal(sp.block.uid));
  for (let i = 0; i < external.length; i++) {
    for (let j = i + 1; j < external.length; j++) {
      const a = external[i];
      const b = external[j];
      // Same block uid = same foreign UID = already merged into one block.
      if (a.block.uid === b.block.uid) continue;
      const as = sourceIdsOf(a.block);
      const bs = sourceIdsOf(b.block);
      // No provenance means no way to tell one calendar's duplicate from a
      // person who really does have two things booked. Don't ask.
      if (as.size === 0 || bs.size === 0) continue;
      // Two rows in ONE calendar are that calendar's own answer about the user's
      // day, not Pendi's to second-guess.
      let sharesSource = false;
      for (const id of as) {
        if (bs.has(id)) {
          sharesSource = true;
          break;
        }
      }
      if (sharesSource) continue;
      if (!overlaps(a.s, a.e, b.s, b.e)) continue;
      const start = Math.max(a.s, b.s);
      const end = Math.min(a.e, b.e);
      const cover = end - start;
      if (
        cover < (a.e - a.s) * DUPLICATE_MIN_OVERLAP_FRACTION ||
        cover < (b.e - b.s) * DUPLICATE_MIN_OVERLAP_FRACTION
      ) {
        continue;
      }
      if (!titlesLookAlike(a.block.title, b.block.title)) continue;
      // Already answered "different meetings" — fall through, so the settled
      // question stops hiding the real double-booking.
      if (
        distinct.has(
          planConflictId("suspected_duplicate", [a.block.uid, b.block.uid]),
        )
      ) {
        continue;
      }
      duplicatePairs.add(pairKey(a.block.uid, b.block.uid));
      emit("suspected_duplicate", a, b, start, end);
    }
  }

  const fixed = spans.filter((sp) => isFixedBlock(sp.block, pinned));
  for (let i = 0; i < fixed.length; i++) {
    for (let j = i + 1; j < fixed.length; j++) {
      const a = fixed[i];
      const b = fixed[j];
      if (a.block.uid === b.block.uid) continue;
      if (duplicatePairs.has(pairKey(a.block.uid, b.block.uid))) continue;
      // `overlaps` is half-open, so blocks that merely touch at a boundary share
      // no minute.
      if (!overlaps(a.s, a.e, b.s, b.e)) continue;
      // Declared containment: intended nesting, not a clash.
      if (a.block.parentUid === b.block.uid) continue;
      if (b.block.parentUid === a.block.uid) continue;
      // `parentUid` is a hint the placer cannot always supply — a commitment
      // split around lunch leaves a session with no single segment enclosing it
      // — so nesting is recognised from the times too.
      if (encloses(a, b) || encloses(b, a)) continue;
      emit("double_booked", a, b, Math.max(a.s, b.s), Math.min(a.e, b.e));
    }
  }

  // Earliest clash first, ties broken by id, so the same day regenerates to the
  // same list and a diff means something changed.
  return out.sort(
    (x, y) =>
      x.overlapStartMin - y.overlapStartMin ||
      (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  );
}
