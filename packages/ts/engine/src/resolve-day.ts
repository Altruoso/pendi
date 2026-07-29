/**
 * Per-day conflict resolution — the layer that makes a *specific* day coherent.
 *
 * The base schedule places anchors (wind-down, meals, gentle start) at their
 * ideal weekly positions, but a given day's fixed obligations can collide with
 * them (a 21:00–23:00 class vs a 22:00 wind-down). This pass runs after a day
 * is expanded and shifts the mobile blocks around that day's fixed ones:
 *
 *  - **Wind-down yields to late obligations** — it moves to *after* the last
 *    overlapping fixed block, sliding effective lights-out later (you still
 *    wind down; you just do it after class, even past your ideal bedtime).
 *  - **Meals/gentle start** shift to the nearest free slot in a ±90 min band
 *    (shortening if cramped), and are dropped with a note as a last resort.
 *  - **Goal blocks** relocate to the nearest free slot (≤3 h away) that still
 *    respects their category's pre-sleep bar, else are skipped for the day
 *    with an honest note.
 *
 * Fixed-that-day: commitments (work-kind recurring blocks), one-off user adds,
 * and any block the user explicitly modified that day (`pinnedUids`). User
 * choices always win over engine anchors.
 */
import type { PlanBlock } from "@pendi/types";
import { FOCUS_TUNING } from "./catalog.js";
import { energyAt, awakeWindow } from "./energy-model.js";
import { hyperfocusProne } from "./focus-style.js";
import { GOAL_CONFIG, daypartOf } from "./goal-config.js";
import {
  bandFor,
  clock,
  durationMin,
  isoAt,
  minutesOfISO,
  overlaps,
  type Interval,
} from "./time.js";

export interface DayResolution {
  blocks: PlanBlock[];
  conflictNotes: string[];
  /** When the day actually reaches lights-out (≥ ideal sleep when pushed late). */
  effectiveSleepMin: number;
}

/** The day's fixed points: easing in, easing out, and every break. Breaks are
 *  matched by uid PREFIX rather than by name — the list is the user's now, so
 *  "breakfast, lunch, dinner" is no longer something this file can enumerate. */
const isAnchor = (uid: string): boolean =>
  uid === "gentle-start" || uid === "wind-down" || uid.startsWith("break-");
const STEP = 15;
/** Wind-down chases a late class at most this far past its ideal start. */
const MAX_WIND_DOWN_SHIFT = 180;
/** A displaced goal looks this far (each direction) for a new home. */
const MAX_GOAL_SHIFT = 180;
/** Anchor meals look this far around their ideal slot. */
const ANCHOR_BAND = 90;
/** Lights-out lands when wind-down ends (no extra padding — honest math). */
const SETTLE_MIN = 0;

/**
 * Fixed for the day: obligations, one-off adds (imported calendar events and
 * project sessions among them), and blocks the user pinned by moving or
 * resizing them today.
 *
 * THE definition of "Pendi does not own this" — exported because the conflict
 * pass (conflicts.ts) has to answer the same question and a second copy of this
 * predicate is a guarantee the two will disagree eventually. Here it decides
 * what may not be MOVED; there it decides what may not be moved and therefore
 * has to be REPORTED when two of them land on the same minutes.
 */
export const isFixedBlock = (
  b: PlanBlock,
  pinned: ReadonlySet<string>,
): boolean => b.kind === "work" || !b.recurring || pinned.has(b.uid);

export function resolveDayConflicts(
  blocks: PlanBlock[],
  profile: { wake: string; sleep: string },
  date: string,
  baseline: number[],
  pinnedUids: ReadonlySet<string> = new Set(),
  opts?: {
    /** disengagement "sticky" (docs/ATTENTION_STYLE.md §2): buffer after
     *  high-interest blocks; wind-down honestly chases them. Absent = today. */
    sticky?: boolean;
    /** activation "hard" (§1): dreaded blocks get entry runway (hard to
     *  enter, fast to leave). Absent = today. */
    hard?: boolean;
  },
): DayResolution {
  const sticky = opts?.sticky === true;
  const hard = opts?.hard === true;
  // Unfold a wall-clock minute into the waking frame (early-AM ⇒ next day).
  const { wake, sleep, unfold } = awakeWindow(profile);

  const notes: string[] = [];
  const out: PlanBlock[] = [];
  /** Intervals already settled this day (fixed first, mobiles as they land). */
  const placed: Interval[] = [];
  const free = (s: number, e: number) =>
    !placed.some(([a, b]) => overlaps(s, e, a, b));

  type Span = { block: PlanBlock; s: number; e: number };
  /**
   * The block's stretch of the waking frame. Length comes from `durationMin` —
   * the shared single-wrap rule — rather than from unfolding the end: a block
   * ending AT midnight has an end of "00:00", and `unfold` only lifts that into
   * tomorrow when the person wakes after midnight. For a wake of exactly 00:00
   * it does not, and the block collapsed to the 5-minute floor, handing its last
   * hour back to the placer as free time. Anchoring the length to the duration
   * makes the span right in every frame. The 5-minute floor still stands, so a
   * zero-length block keeps blocking its own minute.
   */
  const spanOf = (b: PlanBlock): Span => {
    const s = unfold(minutesOfISO(b.start));
    return { block: b, s, e: s + Math.max(5, durationMin(b.start, b.end)) };
  };

  const fixed: Span[] = [];
  const mobiles: Span[] = [];
  for (const b of blocks) {
    (isFixedBlock(b, pinnedUids) ? fixed : mobiles).push(spanOf(b));
  }

  // Sticky disengagement (§2): a high-interest block occupies a little more
  // than its clock time — one "just one more" re-engagement cycle — so meal,
  // goal, and gentle placements never butt right against it. The buffer
  // widens before wind-down/sleep (protected anchors: sleep > meals > …).
  const idealWindDownStart =
    blocks
      .map((b) =>
        b.uid === "wind-down" ? unfold(minutesOfISO(b.start)) : null,
      )
      .find((m) => m != null) ?? sleep - 60;
  const stickyBufferAfter = (e: number): number => {
    if (!sticky) return 0;
    const preSleep =
      (idealWindDownStart >= e && idealWindDownStart - e <= 90) ||
      sleep - e <= 90;
    return preSleep
      ? FOCUS_TUNING.stickyBufferPreSleepMin
      : FOCUS_TUNING.stickyBufferMin;
  };
  const guardedEnd = (block: PlanBlock, e: number): number =>
    sticky && hyperfocusProne(block) ? e + stickyBufferAfter(e) : e;
  // A dreaded block is hard to ENTER: pad its runway so nothing butts against
  // its start (the wall is at the door). Its end stays tight, since dreaded
  // work is left fast, with no reset period (escape, not absorption).
  const guardedStart = (block: PlanBlock, s: number): number =>
    hard && block.appeal === "dread" ? s - FOCUS_TUNING.dreadLeadInMin : s;

  for (const f of fixed) {
    placed.push([guardedStart(f.block, f.s), guardedEnd(f.block, f.e)]);
    out.push(f.block);
  }

  // Meals share time with chosen leisure by design — dinner alongside an
  // episode the user placed there is a feature, not a conflict. They only
  // dodge hard obligations (work/class/meetings) and other anchors — plus,
  // for sticky users, high-interest blocks: mid-hyperfocus the meal honestly
  // won't happen ("miss meals" is the AHQ's own cost), so it lands after the
  // buffer instead.
  const hardPlaced: Interval[] = fixed
    .filter(
      (f) => f.block.kind === "work" || (sticky && hyperfocusProne(f.block)),
    )
    .map((f) => [guardedStart(f.block, f.s), guardedEnd(f.block, f.e)]);
  const anchorPlaced: Interval[] = [];
  const freeForBreak = (s: number, e: number) =>
    !hardPlaced.some(([a, b]) => overlaps(s, e, a, b)) &&
    !anchorPlaced.some(([a, b]) => overlaps(s, e, a, b));

  /** Re-stamp a block at a (possibly new) start, re-banding its energy. */
  const emit = (span: Span, newStart?: number, newDur?: number): void => {
    const s = newStart ?? span.s;
    const dur = newDur ?? span.e - span.s;
    const endMin = Math.min(s + dur, 1439 + 1440); // guard absurd spans
    placed.push([s, guardedEnd(span.block, s + dur)]);
    if (s === span.s && dur === span.e - span.s) {
      out.push(span.block);
      return;
    }
    out.push({
      ...span.block,
      start: isoAt(date, s),
      end: isoAt(date, Math.min(s + dur, s < 1440 ? 1439 : endMin)),
      energy: bandFor(energyAt(baseline, s % 1440)),
      // A relocation can shift a goal across a daypart boundary, and its copy
      // claims the daypart it sits in — re-derive from the day's REAL start.
      // Raw `s` on purpose: a past-midnight start stays "evening", which is
      // what daypartOf's else-branch yields for ≥1440.
      ...(span.block.category
        ? {
            recommendation: GOAL_CONFIG[span.block.category].copy(
              span.block.interest ?? span.block.title,
              daypartOf(s),
            ),
          }
        : {}),
    });
  };

  // ── 1. Wind-down yields to late fixed blocks ───────────────────────────────
  let effectiveSleepMin = sleep;
  const wdIdx = mobiles.findIndex((m) => m.block.uid === "wind-down");
  if (wdIdx >= 0) {
    const wd = mobiles.splice(wdIdx, 1)[0];
    const dur = wd.e - wd.s;
    // Fixed blocks that intrude on the pre-sleep stretch [wind-down, sleep+shift].
    // Sticky disengagement (§2): a late-running high-interest block counts
    // too, even when mobile — wind-down honestly lands after it instead of
    // pretending they don't overlap.
    const intruders = [
      ...fixed,
      ...(sticky ? mobiles.filter((m) => hyperfocusProne(m.block)) : []),
    ].filter((f) => overlaps(f.s, f.e, wd.s, sleep + MAX_WIND_DOWN_SHIFT));
    const latestEnd = intruders.length
      ? Math.max(...intruders.map((f) => f.e))
      : null;
    if (latestEnd !== null && latestEnd > wd.s) {
      const newStart = Math.min(
        latestEnd,
        wd.s + MAX_WIND_DOWN_SHIFT,
        1439 + 1440 - dur,
      );
      const lightsOut = newStart + dur + SETTLE_MIN;
      effectiveSleepMin = Math.max(sleep, lightsOut);
      const culprit = intruders.reduce((a, b) => (a.e >= b.e ? a : b));
      notes.push(
        `${culprit.block.title} runs till ${clock(latestEnd)} — wind down after it; lights out ≈ ${clock(lightsOut)}.`,
      );
      emit(wd, newStart);
    } else {
      emit(wd);
    }
  }

  // ── 2. Meals + gentle start shift within their band ───────────────────────
  // Meals use the soft collision rule (hard obligations + anchors only);
  // the gentle start still avoids everything — easing in during a user-
  // placed event is meaningless.
  const anchors = mobiles
    .filter((m) => isAnchor(m.block.uid))
    .sort((a, b) => a.s - b.s);
  for (const a of anchors) {
    const dur = a.e - a.s;
    const isBreak = a.block.uid !== "gentle-start";
    const fits = isBreak ? freeForBreak : free;
    if (fits(a.s, a.e)) {
      if (isBreak) anchorPlaced.push([a.s, a.e]);
      emit(a);
      continue;
    }
    const findSlot = (d: number): number | null => {
      for (let off = 0; off <= ANCHOR_BAND; off += STEP) {
        for (const s of off === 0 ? [a.s] : [a.s + off, a.s - off]) {
          if (s < wake || s + d > effectiveSleepMin) continue;
          if (fits(s, s + d)) return s;
        }
      }
      return null;
    };
    const slot = findSlot(dur) ?? findSlot(Math.min(dur, 20));
    if (slot !== null) {
      const d = fits(slot, slot + dur) ? dur : Math.min(dur, 20);
      if (isBreak) anchorPlaced.push([slot, slot + d]);
      emit(a, slot, d);
    } else if (a.block.uid === "gentle-start") {
      notes.push("Straight into the day today — no room for a gentle start.");
    } else {
      notes.push(
        `No clear gap for ${a.block.title.toLowerCase()} today — keep something quick handy.`,
      );
    }
  }

  // ── 3. Displaced goals find the nearest free slot or sit the day out ──────
  const goals = mobiles
    .filter((m) => !isAnchor(m.block.uid))
    .sort((a, b) => a.s - b.s);
  for (const g of goals) {
    const dur = g.e - g.s;
    if (free(g.s, g.e)) {
      emit(g);
      continue;
    }
    const bar = g.block.category
      ? GOAL_CONFIG[g.block.category].avoidBeforeSleepMin
      : 0;
    const latest = effectiveSleepMin - bar - dur;
    let found: number | null = null;
    for (let off = STEP; off <= MAX_GOAL_SHIFT && found === null; off += STEP) {
      for (const s of [g.s + off, g.s - off]) {
        if (s < wake + 30 || s > latest) continue;
        if (free(s, s + dur)) {
          found = s;
          break;
        }
      }
    }
    if (found !== null) {
      emit(g, found);
    } else {
      notes.push(`Skipped ${g.block.title.toLowerCase()} — today's packed.`);
    }
  }

  out.sort((a, b) => (a.start < b.start ? -1 : 1));
  return { blocks: out, conflictNotes: notes, effectiveSleepMin };
}
