/**
 * Conflict DETECTION — naming a clash the day cannot settle by itself.
 *
 * This pass repairs nothing, and that is the entire point (docs/SCHEDULING.md).
 * `resolveDayConflicts` moves the blocks Pendi owns out of the way of the ones
 * it does not; when the collision is between two things it does NOT own, there
 * is nobody left to move and no honest fix. Shuffling either side would be
 * Pendi rewriting a commitment somebody else made. So it says what it sees,
 * points at the specific blocks, and lets the person answer.
 *
 * Two kinds, both deliberately narrow:
 *
 *  - **`double_booked`** — two IMMOVABLE blocks on genuinely shared minutes.
 *    Overlap is a supported rendering (the timeline lane-packs), so this is a
 *    claim about semantics, not layout: intended nesting is not a clash, and a
 *    mobile block that merely sits under a meeting is not one either, because
 *    Pendi can and does move that one.
 *  - **`suspected_duplicate`** — two IMPORTED events that look like the same
 *    real meeting reaching the user through two calendars, but whose foreign
 *    UIDs differ, so `externalEventAnchors` could not merge them on the spec's
 *    authority. Reported, never merged. Guessing wrong here folds two real
 *    meetings into one and deletes an appointment, which is far worse than
 *    leaving a duplicate on the timeline, so every rule below is written to miss
 *    rather than to over-report.
 *
 * **Frame: WAKE-UNFOLDED minutes**, the frame `resolve-day.ts`, `projects.ts`
 * and `time.ts`'s `overlaps` already share — a night owl's 00:30 is 1470, not
 * 30. Folding back to clock minutes before emitting is lossy in a way no bound
 * can catch: 23:00→00:30 against 23:45→01:00 overlaps on [1425, 1470], which
 * folds to a start of 1425 and an end of 30 — a range that ends before it
 * begins. The renderer folds for display; the data stays whole.
 */
import type { PlanBlock, PlanConflict, PlanConflictKind } from "@pendi/types";
import { isValidConflictSpan, planConflictId } from "@pendi/types";
import { isFixedBlock } from "./resolve-day.js";
import { minutesOfISO, overlaps } from "./time.js";

/** Upper bound `PlanConflict` accepts: two days of minutes less one, which no
 *  single day's placement can exceed (`unfold` adds at most 1440 to a value at
 *  most 1439). */
const MAX_CONFLICT_MIN = 2879;

/**
 * How alike two imported titles have to read before Pendi will ask whether they
 * are the same meeting — Sørensen–Dice over normalized word sets.
 *
 * High on purpose. At 0.85 a four-word title tolerates one differing word and a
 * three-word title tolerates none, so "Design review" and "Design sync" (0.5)
 * stay two meetings, while "Weekly design review" against "Weekly design review
 * sync" (0.857) is worth asking about. The cost of the two errors is not
 * symmetric: a missed duplicate is a redundant block the user can ignore, and a
 * false one is Pendi implying two real appointments are the same.
 */
const DUPLICATE_TITLE_SIMILARITY = 0.85;

/**
 * How much of each event the overlap has to cover before two similar titles are
 * treated as possibly-one-meeting. Copies of the same meeting overlap almost
 * completely; two genuinely different things that merely brush past each other
 * at the edges are not duplicates however alike they read.
 */
const DUPLICATE_MIN_OVERLAP_FRACTION = 0.5;

export interface ConflictPassOptions {
  /**
   * Map a wall-clock minute into this day's waking frame — `awakeWindow`'s
   * `unfold`. Required rather than defaulted: the frame is the profile's, and a
   * detector quietly assuming midnight-to-midnight would invert every night
   * owl's evening.
   */
  unfold: (m: number) => number;
  /** Uids the user pinned today by moving or resizing them — `isFixedBlock`'s
   *  third path. Same set `resolveDayConflicts` was given, or the two passes
   *  disagree about what Pendi is allowed to move. */
  pinnedUids?: ReadonlySet<string>;
  /**
   * Is this uid an imported-calendar block? Injected rather than imported from
   * schedule.ts, which owns the prefix AND calls this pass — importing it back
   * would close a module cycle for one string comparison. Absent means nothing
   * counts as imported, so the duplicate check finds nothing.
   */
  isExternal?: (uid: string) => boolean;
  /**
   * `PlanConflict.id`s the user answered `distinct` — "those two imported events
   * are NOT the same meeting, they are two different things".
   *
   * Needed because the duplicate question SUPPRESSES the double-booking for the
   * same pair (see below): while "are these one meeting?" is open, asking "these
   * two clash" as well would be two questions about one observation. But once
   * the answer is `distinct`, the service filters the duplicate away and the
   * double-booking was never emitted — so Pendi would go quiet about two
   * genuinely different meetings sitting on the same minutes, which is new
   * information the user has not been shown and the exact thing this pass exists
   * to surface.
   *
   * A pair listed here therefore skips the duplicate and falls through to the
   * double-booked check.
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
 *  dropped. Unicode-aware, so a non-Latin title still yields its own words
 *  rather than collapsing to nothing. */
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
    // At least one shared word has to carry meaning. Without this, "A" and "A"
    // — or two titles sharing only "in" — score a perfect 1.0.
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

/**
 * Is `inner` nested INSIDE `outer` rather than fighting it? Strictly shorter and
 * fully covered — the same rule `computeBalance` uses to decide what is a guest
 * and what is a co-tenant. Two blocks sharing a span exactly are not container
 * and contents; they are two things booked at the same time, which is the thing
 * this file exists to report.
 */
const encloses = (outer: Span, inner: Span): boolean =>
  outer.s <= inner.s &&
  inner.e <= outer.e &&
  inner.e - inner.s < outer.e - outer.s;

/**
 * The day's unresolvable clashes, sorted by when they start.
 *
 * Pure and side-effect free: it reads the final block list and returns findings.
 * It never touches a block. An empty array means the pass ran and found nothing,
 * which is a different statement from `GeneratedDayPlan.conflicts` being absent
 * (the pass did not run) — see the field's contract in `@pendi/types`.
 */
export function detectPlanConflicts(
  blocks: PlanBlock[],
  opts: ConflictPassOptions,
): PlanConflict[] {
  const pinned = opts.pinnedUids ?? new Set<string>();
  const isExternal = opts.isExternal ?? (() => false);
  const distinct = opts.distinctPairs ?? new Set<string>();

  const spans: Span[] = [];
  for (const block of blocks) {
    // A conflict id is a PERSISTED decision key built from uids. A block with no
    // uid cannot be pointed at, so a decision about it could never be recalled —
    // and worse, every such block would share the same key.
    if (!block.uid) continue;
    const s = opts.unfold(minutesOfISO(block.start));
    const e = opts.unfold(minutesOfISO(block.end));
    // Zero-length and inverted spans own no minutes, so nothing can collide with
    // them. Inverted is reachable: `unfold` sends a pre-wake start to tomorrow,
    // so a block straddling the wake time reads backwards. Reporting on that is
    // reporting on an artefact of the frame.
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
    // Unreachable by construction — `overlaps` already guaranteed end > start —
    // but the invariant is cheap to hold and expensive to lose: a conflict whose
    // span ends before it begins renders as nothing and reads as a bug in the
    // UI, three layers from here.
    if (!isValidConflictSpan(conflict)) return;
    if (emitted.has(conflict.id)) return;
    emitted.add(conflict.id);
    out.push(conflict);
  };

  // ── suspected_duplicate, FIRST ─────────────────────────────────────────────
  // Before double_booked, because a pair flagged as possibly-one-meeting must
  // not also be flagged as double-booked: they are the same observation, and
  // asking twice about one pair of blocks makes the resolution surface look
  // broken. "Are these the same meeting?" is the question that subsumes the
  // other one — answering it settles both.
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
      // Sharing a calendar means this is that calendar's own doing — two rows,
      // two UIDs, its answer to what belongs on the user's day. Not Pendi's
      // call to second-guess.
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
      // Already answered "different meetings". Do not ask again, and — the
      // point of the check — do not let the settled question keep the real
      // double-booking hidden. Fall through so the pass below reports it.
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

  // ── double_booked ─────────────────────────────────────────────────────────
  const fixed = spans.filter((sp) => isFixedBlock(sp.block, pinned));
  for (let i = 0; i < fixed.length; i++) {
    for (let j = i + 1; j < fixed.length; j++) {
      const a = fixed[i];
      const b = fixed[j];
      if (a.block.uid === b.block.uid) continue;
      if (duplicatePairs.has(pairKey(a.block.uid, b.block.uid))) continue;
      // Strict: `overlaps` is half-open, so blocks that merely touch at a
      // boundary (one ends at 10:00, the next starts at 10:00) share no minute.
      if (!overlaps(a.s, a.e, b.s, b.e)) continue;
      // Declared containment — the placer said outright that one sits inside the
      // other (a project session carved out of the commitment it was paired
      // `during`). Intended nesting, not a clash.
      if (a.block.parentUid === b.block.uid) continue;
      if (b.block.parentUid === a.block.uid) continue;
      // Undeclared containment. `parentUid` is a hint the placer cannot always
      // supply — a commitment split around lunch leaves a session with no single
      // segment enclosing it — so nesting is also recognised from the times,
      // exactly as `computeBalance` does it.
      if (encloses(a, b) || encloses(b, a)) continue;
      emit("double_booked", a, b, Math.max(a.s, b.s), Math.min(a.e, b.e));
    }
  }

  // Deterministic order: earliest clash first, ties broken by the id, so the
  // same day regenerates to the same list and a diff means something changed.
  return out.sort(
    (x, y) =>
      x.overlapStartMin - y.overlapStartMin ||
      (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  );
}
