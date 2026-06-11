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
import { energyAt, parseClock } from "./energy-model.js";
import { GOAL_CONFIG } from "./goal-config.js";
import {
  bandFor,
  clock,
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

const ANCHOR_UIDS = new Set([
  "gentle-start",
  "breakfast",
  "lunch",
  "dinner",
  "wind-down",
]);
const STEP = 15;
/** Wind-down chases a late class at most this far past its ideal start. */
const MAX_WIND_DOWN_SHIFT = 180;
/** A displaced goal looks this far (each direction) for a new home. */
const MAX_GOAL_SHIFT = 180;
/** Anchor meals look this far around their ideal slot. */
const ANCHOR_BAND = 90;
/** Lights-out lands when wind-down ends (no extra padding — honest math). */
const SETTLE_MIN = 0;

/** Fixed for the day: obligations, one-off adds, and user-pinned blocks. */
const isFixedBlock = (b: PlanBlock, pinned: ReadonlySet<string>): boolean =>
  b.kind === "work" || !b.recurring || pinned.has(b.uid);

export function resolveDayConflicts(
  blocks: PlanBlock[],
  profile: { wake: string; sleep: string },
  date: string,
  baseline: number[],
  pinnedUids: ReadonlySet<string> = new Set(),
): DayResolution {
  const wake = parseClock(profile.wake);
  let sleep = parseClock(profile.sleep);
  if (sleep <= wake) sleep += 1440;
  // Unfold a wall-clock minute into the waking frame (early-AM ⇒ next day).
  const unfold = (m: number) => (m < wake ? m + 1440 : m);

  const notes: string[] = [];
  const out: PlanBlock[] = [];
  /** Intervals already settled this day (fixed first, mobiles as they land). */
  const placed: Interval[] = [];
  const free = (s: number, e: number) =>
    !placed.some(([a, b]) => overlaps(s, e, a, b));

  type Span = { block: PlanBlock; s: number; e: number };
  const spanOf = (b: PlanBlock): Span => {
    const s = unfold(minutesOfISO(b.start));
    const rawEnd = minutesOfISO(b.end);
    const e = Math.max(s + 5, unfold(rawEnd) >= s ? unfold(rawEnd) : s + 5);
    return { block: b, s, e };
  };

  const fixed: Span[] = [];
  const mobiles: Span[] = [];
  for (const b of blocks) {
    (isFixedBlock(b, pinnedUids) ? fixed : mobiles).push(spanOf(b));
  }
  for (const f of fixed) {
    placed.push([f.s, f.e]);
    out.push(f.block);
  }

  // Meals share time with chosen leisure by design — dinner alongside an
  // episode the user placed there is a feature, not a conflict. They only
  // dodge hard obligations (work/class/meetings) and other anchors.
  const hardPlaced: Interval[] = fixed
    .filter((f) => f.block.kind === "work")
    .map((f) => [f.s, f.e]);
  const anchorPlaced: Interval[] = [];
  const freeForMeal = (s: number, e: number) =>
    !hardPlaced.some(([a, b]) => overlaps(s, e, a, b)) &&
    !anchorPlaced.some(([a, b]) => overlaps(s, e, a, b));

  /** Re-stamp a block at a (possibly new) start, re-banding its energy. */
  const emit = (span: Span, newStart?: number, newDur?: number): void => {
    const s = newStart ?? span.s;
    const dur = newDur ?? span.e - span.s;
    const endMin = Math.min(s + dur, 1439 + 1440); // guard absurd spans
    placed.push([s, s + dur]);
    if (s === span.s && dur === span.e - span.s) {
      out.push(span.block);
      return;
    }
    out.push({
      ...span.block,
      start: isoAt(date, s),
      end: isoAt(date, Math.min(s + dur, s < 1440 ? 1439 : endMin)),
      energy: bandFor(energyAt(baseline, s % 1440)),
    });
  };

  // ── 1. Wind-down yields to late fixed blocks ───────────────────────────────
  let effectiveSleepMin = sleep;
  const wdIdx = mobiles.findIndex((m) => m.block.uid === "wind-down");
  if (wdIdx >= 0) {
    const wd = mobiles.splice(wdIdx, 1)[0];
    const dur = wd.e - wd.s;
    // Fixed blocks that intrude on the pre-sleep stretch [wind-down, sleep+shift].
    const intruders = fixed.filter((f) =>
      overlaps(f.s, f.e, wd.s, sleep + MAX_WIND_DOWN_SHIFT),
    );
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
    .filter((m) => ANCHOR_UIDS.has(m.block.uid))
    .sort((a, b) => a.s - b.s);
  for (const a of anchors) {
    const dur = a.e - a.s;
    const isMeal = a.block.uid !== "gentle-start";
    const fits = isMeal ? freeForMeal : free;
    if (fits(a.s, a.e)) {
      if (isMeal) anchorPlaced.push([a.s, a.e]);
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
      if (isMeal) anchorPlaced.push([slot, slot + d]);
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
    .filter((m) => !ANCHOR_UIDS.has(m.block.uid))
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
