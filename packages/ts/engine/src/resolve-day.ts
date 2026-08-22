/**
 * Per-day conflict resolution: the base schedule is the weekly ideal, and this
 * pass repairs one day against that day's fixed reality by shifting Pendi's
 * mobile anchors around it. The rules are docs/ENERGY_MODEL.md §6.3.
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

/** The day's fixed points: easing in, easing out, and every break. Breaks match
 *  on uid PREFIX because the break list is the user's — "breakfast, lunch,
 *  dinner" is not something this file can enumerate. */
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
 * **THE definition of "Pendi does not own this"**, and exported so conflicts.ts
 * answers the same question from the same predicate — here it decides what may
 * not be MOVED, there what must therefore be REPORTED.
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
     *  high-interest blocks. Absent leaves placement unchanged. */
    sticky?: boolean;
    /** activation "hard" (§1): dreaded blocks get entry runway. Absent leaves
     *  placement unchanged. */
    hard?: boolean;
  },
): DayResolution {
  const sticky = opts?.sticky === true;
  const hard = opts?.hard === true;
  const { wake, sleep, unfold } = awakeWindow(profile);

  const notes: string[] = [];
  const out: PlanBlock[] = [];
  /** Intervals already settled this day (fixed first, mobiles as they land). */
  const placed: Interval[] = [];
  const free = (s: number, e: number) =>
    !placed.some(([a, b]) => overlaps(s, e, a, b));

  type Span = { block: PlanBlock; s: number; e: number };
  /**
   * The block's stretch of the waking frame. **Length comes from `durationMin`,
   * never from unfolding the end**: a block ending AT midnight ends at "00:00",
   * and `unfold` lifts that into tomorrow only when the person wakes after
   * midnight — at a wake of exactly 00:00 the span would collapse to the
   * 5-minute floor and hand its last hour back to the placer as free time.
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

  // Sticky disengagement (docs/ATTENTION_STYLE.md §2): a high-interest block
  // occupies a little more than its clock time, and the buffer widens before
  // wind-down/sleep.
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
  // A dreaded block is padded at the START, not the end: the wall is at the
  // door, and dreaded work is left fast — escape, not absorption.
  const guardedStart = (block: PlanBlock, s: number): number =>
    hard && block.appeal === "dread" ? s - FOCUS_TUNING.dreadLeadInMin : s;

  for (const f of fixed) {
    placed.push([guardedStart(f.block, f.s), guardedEnd(f.block, f.e)]);
    out.push(f.block);
  }

  // Meals share time with chosen leisure BY DESIGN — dinner alongside an
  // episode the user placed there is a feature, not a conflict — so they dodge
  // only hard obligations, other anchors, and (for sticky users) high-interest
  // blocks, where the meal honestly would not happen.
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
      // A relocation can carry a goal across a daypart boundary and its copy
      // names the daypart, so re-derive. Raw `s` on purpose: ≥1440 keeps a
      // past-midnight start reading as "evening".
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

  let effectiveSleepMin = sleep;
  const wdIdx = mobiles.findIndex((m) => m.block.uid === "wind-down");
  if (wdIdx >= 0) {
    const wd = mobiles.splice(wdIdx, 1)[0];
    const dur = wd.e - wd.s;
    // For a sticky user a late-running high-interest block intrudes too, even
    // though it is mobile: wind-down lands after it rather than through it.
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

  // The gentle start avoids EVERYTHING, unlike meals — easing into the day
  // during an event the user placed is meaningless.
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
