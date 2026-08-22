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
 * session left alone for six hours is simply read forward when someone asks.
 *
 * **Two invariants hold, asserted by the services that write this row rather
 * than by a `.refine()`** — a refinement on an entity schema makes `.omit()` and
 * `.partial()` THROW at module evaluation, taking the API down at import,
 * invisibly to `tsc`:
 *
 *  1. `phaseEndsAt` is absent **iff** the timer is paused.
 *  2. `pausedFrom` and `pausedRemainingSec` are present **iff** it is paused.
 *
 * {@link deriveFocusNow} reads the STRUCTURE rather than trusting the label, so
 * a row breaking either invariant derives as paused instead of misreporting a
 * countdown, and never throws.
 *
 * There is no `id`: the `focus_state` row id IS the user id, so "a second live
 * timer" is a state the storage layer cannot represent. `version` is the CAS
 * token every write carries.
 */
export const LiveFocusSession = z.object({
  /** When the whole RUN began, not the current phase. */
  startedAt: z.iso.datetime(),
  workMin: z.number().int().min(5).max(120),
  /** `0` is legal and deliberate: work intervals then run back to back, and
   *  each one still counts. */
  breakMin: z.number().int().min(0).max(60),
  phase: FocusPhase,
  /** When the CURRENT phase began; a resume re-stamps it. */
  phaseStartedAt: z.iso.datetime(),
  /** When the current phase is due to end. ABSENT ⟺ paused (invariant 1). */
  phaseEndsAt: z.iso.datetime().optional(),
  /** Which phase the pause interrupted. Present ⟺ paused (invariant 2). */
  pausedFrom: z.enum(["work", "break"]).optional(),
  /** What was left of that phase when it was paused. Present ⟺ paused. */
  pausedRemainingSec: z.number().int().min(0).optional(),
  /** Intervals finished BEFORE the current phase. The live total is this plus
   *  whatever has rolled by since — never read it alone. */
  completedIntervals: z.number().int().min(0).default(0),
  /** What the run is for. Both optional: a timer needs no subject. */
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
  /** A caller sends the version it rendered; a mismatch is somebody else's
   *  change rather than a retry, and answers 409. */
  version: z.number().int().min(1),
  updatedAt: z.iso.datetime(),
});
export type LiveFocusSession = z.infer<typeof LiveFocusSession>;

/** `replace: false` refuses with `FOCUS_ALREADY_ACTIVE` when a timer is already
 *  running, so a second device asks first; `true` abandons the standing one. */
export const StartFocusRequest = z.object({
  workMin: z.number().int().min(5).max(120).default(25),
  breakMin: z.number().int().min(0).max(60).default(5),
  todoId: z.string().optional(),
  blockUid: z.string().optional(),
  replace: z.boolean().default(false),
});
export type StartFocusRequest = z.infer<typeof StartFocusRequest>;

/**
 * Re-point a running timer at, or away from, what it is for. The family rule
 * `UpdateTodoRequest` (todos.ts) states applies: absent leaves it, `null`
 * REMOVES it, a value replaces it.
 *
 * `version` is not optional: retargeting is a write like any other, and a stale
 * one must lose rather than silently win.
 */
export const UpdateLiveFocusRequest = z.object({
  version: z.number().int().min(1),
  todoId: z.string().nullable().optional(),
  blockUid: z.string().nullable().optional(),
});
export type UpdateLiveFocusRequest = z.infer<typeof UpdateLiveFocusRequest>;

/** `finish` records what was completed; `abandon` throws it away. */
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

/** What a live row means at one instant — see {@link deriveFocusNow}. */
export interface DerivedFocus {
  phase: FocusPhase;
  /** Never negative and never more than the phase lasts. `0` means the phase is
   *  due to turn over this second. */
  remainingSec: number;
  /** The row's stored count plus every interval that rolled by unattended.
   *  Never decreases as `nowMs` advances. */
  completedIntervals: number;
  /** Almost certainly a run someone walked away from. Surface it as an offer to
   *  tidy up, never as an alarm and never by deleting the row. */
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
 * Deterministic and clock-free: `nowMs` is the ONLY time source, so two surfaces
 * rendering the same row at the same instant cannot disagree.
 *
 * **Running timers roll forward.** Time past the stored phase's end is spent on
 * the alternating phases that would have followed, so a session left alone
 * through three cycles reports the phase it is genuinely in and the intervals it
 * genuinely finished.
 *
 * **Paused timers hold**, reporting the remainder they were paused with and no
 * countdown at all. A row breaking the file's invariants is read as paused
 * rather than throwing: a corrupt row should be recoverable by hand, not a 500.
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

  // Past the boundary: a work phase that finishes is an interval earned.
  const elapsed = nowMs - endsMs;
  const earned = s.completedIntervals + (stored === "work" ? 1 : 0);

  if (breakMs <= 0) {
    const rolled = Math.floor(elapsed / workMs);
    return {
      phase: "work",
      remainingSec: secondsLeft(workMs - (elapsed % workMs), s.workMin * 60),
      completedIntervals: earned + rolled,
      stale,
    };
  }

  // One full [work, break] pair per cycle whichever half we start on, so each
  // elapsed cycle contains exactly one work phase.
  const cycleMs = workMs + breakMs;
  const cycles = Math.floor(elapsed / cycleMs);
  const rest = elapsed % cycleMs;
  const intervals = earned + cycles;

  if (stored === "work") {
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

  // From a break boundary the next phase is work, so once we are past it that
  // one counted too — hence the `+ 1` in the second branch.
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
