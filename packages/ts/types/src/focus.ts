// The LIVE pomodoro — the one a person is inside right now, held by the server
// so a phone, a laptop and a chat bot all see the same timer. The finished runs
// it leaves behind are `FocusSession` (todos.ts), which this file records into.

import { z } from "zod";
import { FocusSession } from "./todos.js";

/** Where a live timer is: counting down work, counting down a break, or
 *  stopped mid-phase with its remainder held. */
export const FocusPhase = z.enum(["work", "break", "paused"]);
export type FocusPhase = z.infer<typeof FocusPhase>;

/**
 * The live timer, as stored.
 *
 * **The row records explicit ACTIONS only — start, pause, resume, retarget —
 * and everything between them is derived** ({@link deriveFocusNow}). Nothing
 * ticks: no cron advances a phase, no client writes a countdown back, and a
 * session left alone for six hours is simply read forward when someone next
 * asks. That is what lets three devices and a bot agree without a heartbeat,
 * and why a dropped connection costs nothing.
 *
 * **Two invariants hold, and they are asserted by the services that write this
 * row rather than by a `.refine()`**: a refinement on an entity schema makes
 * `.omit()` and `.partial()` THROW at module evaluation — which takes the API
 * down at import and is invisible to `tsc` (AI.md, "Beware refinements").
 *
 *  1. `phaseEndsAt` is absent **if and only if** the timer is paused. A running
 *     phase always knows when it ends; a paused one has no end to know.
 *  2. `pausedFrom` and `pausedRemainingSec` are present **if and only if** the
 *     timer is paused — they are what a resume rebuilds the next deadline from.
 *
 * {@link deriveFocusNow} reads the STRUCTURE rather than trusting the label, so
 * a row that breaks either invariant derives as paused instead of misreporting
 * a countdown; it never throws.
 *
 * There is no `id`: one live session per person, keyed by the user (the
 * `focus_state` row id IS the user id), so "start a second timer" is a state
 * the storage layer cannot represent. `version` is the CAS token every write
 * carries — see {@link UpdateLiveFocusRequest} and `FocusStateRepository`.
 */
export const LiveFocusSession = z.object({
  /** When the whole run began — the stat the recorded {@link FocusSession}
   *  inherits, and what "you've been at this for 40 minutes" reads. */
  startedAt: z.iso.datetime(),
  workMin: z.number().int().min(5).max(120),
  /** `0` is a legal, deliberate choice: no breaks, so work intervals run
   *  back to back and each one still counts. */
  breakMin: z.number().int().min(0).max(60),
  phase: FocusPhase,
  /** When the CURRENT phase began (a resume re-stamps it). */
  phaseStartedAt: z.iso.datetime(),
  /** When the current phase is due to end. ABSENT ⟺ paused (invariant 1). */
  phaseEndsAt: z.iso.datetime().optional(),
  /** Which phase the pause interrupted. Present ⟺ paused (invariant 2). */
  pausedFrom: z.enum(["work", "break"]).optional(),
  /** What was left of that phase when it was paused. Present ⟺ paused. */
  pausedRemainingSec: z.number().int().min(0).optional(),
  /** Work intervals finished BEFORE the current phase. The live total is
   *  this plus whatever has rolled by since — never read it alone. */
  completedIntervals: z.number().int().min(0).default(0),
  /** What this run is for, if anything: a to-do, or a block on today's plan.
   *  Both optional — a timer needs no subject to be useful. */
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
  /** Bumped by every accepted write. A caller sends the version it rendered;
   *  a mismatch is somebody else's change, not a retry (409). */
  version: z.number().int().min(1),
  updatedAt: z.iso.datetime(),
});
export type LiveFocusSession = z.infer<typeof LiveFocusSession>;

/** Begin a run. `replace` is the answer to "you already have one going": false
 *  (the default) refuses with `FOCUS_ALREADY_ACTIVE` so a second device asks
 *  first, true abandons the standing timer and starts this one. */
export const StartFocusRequest = z.object({
  workMin: z.number().int().min(5).max(120).default(25),
  breakMin: z.number().int().min(0).max(60).default(5),
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
  replace: z.boolean().default(false),
});
export type StartFocusRequest = z.infer<typeof StartFocusRequest>;

/**
 * Re-point a running timer at (or away from) what it is for.
 *
 * **Absent leaves it; `null` REMOVES it; a value replaces it** — the family
 * rule `UpdateTodoRequest` (todos.ts) states in full. Both fields are things a
 * person genuinely takes OFF ("this stopped being about that to-do"), and
 * `.optional()` alone cannot tell "I didn't touch this" from "I unlinked it".
 *
 * `version` is not optional here: retargeting is a write like any other, and a
 * stale one must lose rather than silently win.
 */
export const UpdateLiveFocusRequest = z.object({
  version: z.number().int().min(1),
  todoId: z.string().nullable().optional(),
  blockUid: z.string().nullable().optional(),
});
export type UpdateLiveFocusRequest = z.infer<typeof UpdateLiveFocusRequest>;

/** End a run. `finish` records what was completed; `abandon` throws it away —
 *  the difference between "that's my session" and "never mind, mis-tap". */
export const StopFocusRequest = z.object({
  version: z.number().int().min(1),
  outcome: z.enum(["finish", "abandon"]),
});
export type StopFocusRequest = z.infer<typeof StopFocusRequest>;

/** What the stop left behind. ABSENT means nothing was written down: an
 *  `abandon`, or a `finish` with no completed interval to record — a stopwatch
 *  stopped at four minutes is not a pomodoro, and inventing one would inflate
 *  every focus stat that reads these rows. */
export const StopFocusResponse = z.object({
  recorded: FocusSession.optional(),
});
export type StopFocusResponse = z.infer<typeof StopFocusResponse>;

// ── Derivation: the row plus a clock, and nothing else ───────────────────────

/** What a live row means at one instant — see {@link deriveFocusNow}. */
export interface DerivedFocus {
  phase: FocusPhase;
  /** Seconds left in `phase`, never negative and never more than that phase
   *  lasts. `0` means the phase is due to turn over this second. */
  remainingSec: number;
  /** Work intervals finished by now — the row's stored count plus every one
   *  that rolled by unattended. Never decreases as `nowMs` advances. */
  completedIntervals: number;
  /** Nothing has touched this timer in over twelve hours: almost certainly a
   *  run someone walked away from. Callers surface it as an offer to tidy up
   *  ("still going?"), never as an alarm, and never by deleting it — Pendi
   *  does not silently repair what it does not own. */
  stale: boolean;
}

/** A timer untouched for longer than this is presumed forgotten. */
const STALE_AFTER_MS = 12 * 60 * 60 * 1000;

/** Parse an instant, or null if the row carries something unusable. */
function instant(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

const clamp = (n: number, lo: number, hi: number) =>
  n < lo ? lo : n > hi ? hi : n;

/** Whole seconds left, rounded UP so a countdown reads `1` until the second it
 *  really is `0`, and floored at zero. */
const secondsLeft = (ms: number, capSec: number) =>
  clamp(Math.ceil(ms / 1000), 0, capSec);

/**
 * What a live timer means at `nowMs` — the single answer every surface renders.
 *
 * Deterministic and clock-free: `nowMs` is the ONLY time source, so the API,
 * the web timer, the native app and a bot rendering the same row at the same
 * instant cannot disagree, and a test can walk it minute by minute.
 *
 * **Running timers roll forward.** The stored phase is counted down to its end,
 * and any time past that is spent on the alternating phases that would have
 * followed — work, break, work, … — so a session left alone through three
 * cycles reports the phase it is genuinely in and the intervals it genuinely
 * finished. With `breakMin === 0` the alternation is work after work, and every
 * one of them still counts.
 *
 * **Paused timers hold.** A paused row reports the remainder it was paused
 * with, its intervals unchanged, and no countdown at all — that is the whole
 * point of a pause. A row that breaks the file's invariants (paused-looking but
 * carrying an end, or running-looking with none) is read as paused rather than
 * throwing: a corrupt row should be recoverable by hand, not a 500 on read.
 */
export function deriveFocusNow(
  s: LiveFocusSession,
  nowMs: number,
): DerivedFocus {
  const workMs = s.workMin * 60_000;
  const breakMs = s.breakMin * 60_000;
  const updatedMs = instant(s.updatedAt);
  const endsMs = instant(s.phaseEndsAt);

  // Structure over label (invariant 1): no end instant means nothing is
  // counting down, whatever the `phase` column says.
  if (s.phase === "paused" || endsMs === null) {
    const capSec = (s.pausedFrom === "break" ? s.breakMin : s.workMin) * 60;
    return {
      phase: "paused",
      remainingSec: clamp(s.pausedRemainingSec ?? 0, 0, capSec),
      completedIntervals: s.completedIntervals,
      // A paused timer has no deadline to have missed, so its age is the only
      // evidence that it was abandoned.
      stale: updatedMs !== null && nowMs - updatedMs > STALE_AFTER_MS,
    };
  }

  // A running timer counts as touched by its own phase boundary: one that ends
  // in ten minutes cannot be forgotten, however long ago it was written.
  const touchedMs = Math.max(endsMs, updatedMs ?? endsMs);
  const stale = nowMs - touchedMs > STALE_AFTER_MS;
  const stored: "work" | "break" = s.phase === "break" ? "break" : "work";

  if (nowMs < endsMs) {
    const capSec = (stored === "break" ? s.breakMin : s.workMin) * 60;
    return {
      phase: stored,
      remainingSec: secondsLeft(endsMs - nowMs, capSec),
      completedIntervals: s.completedIntervals,
      stale,
    };
  }

  // Past the boundary: the stored phase finished, and a work phase that
  // finishes is an interval earned.
  const elapsed = nowMs - endsMs;
  const earned = s.completedIntervals + (stored === "work" ? 1 : 0);

  if (breakMs <= 0) {
    // No breaks: every phase from here is work, and each completed one counts.
    const rolled = Math.floor(elapsed / workMs);
    return {
      phase: "work",
      remainingSec: secondsLeft(workMs - (elapsed % workMs), s.workMin * 60),
      completedIntervals: earned + rolled,
      stale,
    };
  }

  // Alternating: one full [work, break] pair per cycle, whichever half we
  // start on. `cycles` full pairs have gone by, each containing one work phase.
  const cycleMs = workMs + breakMs;
  const cycles = Math.floor(elapsed / cycleMs);
  const rest = elapsed % cycleMs;
  const intervals = earned + cycles;

  if (stored === "work") {
    // …so the sequence from the boundary is break, work, break, work.
    return rest < breakMs
      ? {
          phase: "break",
          remainingSec: secondsLeft(breakMs - rest, s.breakMin * 60),
          completedIntervals: intervals,
          stale,
        }
      : {
          phase: "work",
          remainingSec: secondsLeft(workMs - (rest - breakMs), s.workMin * 60),
          completedIntervals: intervals,
          stale,
        };
  }

  // …and from a break boundary it is work, break, work, break — so once we are
  // past that first work phase, it counted too.
  return rest < workMs
    ? {
        phase: "work",
        remainingSec: secondsLeft(workMs - rest, s.workMin * 60),
        completedIntervals: intervals,
        stale,
      }
    : {
        phase: "break",
        remainingSec: secondsLeft(breakMs - (rest - workMs), s.breakMin * 60),
        completedIntervals: intervals + 1,
        stale,
      };
}
