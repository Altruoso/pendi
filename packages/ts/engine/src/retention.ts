/**
 * Spaced practice / retention — the deterministic forgetting-curve science for
 * pacing skill practice (docs/research). An FSRS-lite model: recall decays as a
 * power function of elapsed-time / stability, and each successful, well-spaced
 * session GROWS stability (the spacing effect — reviewing once recall has
 * dropped is a "desirable difficulty"). Pure: data in, dates out; no stored
 * per-session ratings required — a skill's stability is derived from the
 * spacing of its real sessions. Constants + sources: catalog.ts RETENTION_TUNING.
 */
import { RETENTION_TUNING } from "./catalog.js";
import { addDaysISO } from "./time.js";

export { RETENTION_TUNING };

const T = RETENTION_TUNING;
const DAY_MS = 86_400_000;
const clampS = (s: number): number =>
  Math.min(T.maxStabilityDays, Math.max(T.minStabilityDays, s));
/** Fractional days from ISO `a` to ISO `b` (b − a). */
const daysFromTo = (a: string, b: string): number =>
  (Date.parse(b) - Date.parse(a)) / DAY_MS;

/**
 * Recall probability after `elapsedDays` for a memory of `stabilityDays`
 * stability: R = (1 + factor·t/S)^decay ∈ (0,1]. At t = S, R = 0.9.
 */
export function retrievability(
  stabilityDays: number,
  elapsedDays: number,
): number {
  const S = Math.max(T.minStabilityDays, stabilityDays);
  const t = Math.max(0, elapsedDays);
  return (1 + T.factor * (t / S)) ** T.decay;
}

/** Days until recall falls to `target` (default 0.9 → ≈ stability). */
export function nextIntervalDays(
  stabilityDays: number,
  target: number = T.targetRetention,
): number {
  const S = Math.max(T.minStabilityDays, stabilityDays);
  return (S / T.factor) * (target ** (1 / T.decay) - 1);
}

/**
 * New stability after a SUCCESSFUL review found at retrievability `R`. A review
 * that was more "due" (lower R) grows stability more (the spacing effect).
 * Below the lapse line it's a relapse (forgotten): reset toward a small value,
 * prior learning part-credited.
 */
export function reviewStability(
  stabilityDays: number,
  retrievabilityAtReview: number,
): number {
  const S = Math.max(T.minStabilityDays, stabilityDays);
  if (retrievabilityAtReview < T.lapseRetrievability) {
    return clampS(T.lapseStabilityDays);
  }
  return clampS(S * (1 + T.stabilityGrowth * (1 - retrievabilityAtReview)));
}

export interface PracticeFreshness {
  /** Current stability (days-to-90%-recall) derived from the practice history. */
  stabilityDays: number;
  /** Recall probability right now ∈ (0,1] — "how fresh the skill is". */
  retrievability: number;
  /** The last-practiced timestamp (ISO) the freshness was computed from. */
  lastReviewedAt: string;
  /** Next ideal review date (ISO, day-granular). */
  nextReviewDate: string;
  /** True when recall has dropped to/below the review threshold (≈ rusty). */
  due: boolean;
}

/**
 * Walk a skill's practice history (session timestamps, any order) through the
 * forgetting model to get its CURRENT freshness — deriving stability from the
 * spacing of real sessions, so no per-session rating or stored state is needed.
 * `null` when there's no history to reason from.
 */
export function freshnessFromSessions(
  sessionTimestamps: readonly string[],
  nowISO: string,
): PracticeFreshness | null {
  const dates = [...sessionTimestamps].filter(Boolean).sort();
  if (!dates.length) return null;
  let S: number = T.initialStabilityDays;
  let last = dates[0];
  for (let i = 1; i < dates.length; i++) {
    const elapsed = daysFromTo(last, dates[i]);
    if (elapsed <= 0) continue; // same-instant / out-of-order: count as one review
    S = reviewStability(S, retrievability(S, elapsed));
    last = dates[i];
  }
  const elapsedNow = Math.max(0, daysFromTo(last, nowISO));
  const R = retrievability(S, elapsedNow);
  return {
    stabilityDays: S,
    retrievability: R,
    lastReviewedAt: last,
    nextReviewDate: addDaysISO(
      last.slice(0, 10),
      Math.max(1, Math.round(nextIntervalDays(S))),
    ),
    due: R <= T.reviewThreshold,
  };
}

/**
 * SM-2 / fixed-ladder fallback interval (days) for the `reviewIndex`-th session
 * when there's no model to fit yet — the zero-config default ladder
 * 1, 3, 7, 14, 30, then expanding. Index 0 is the first review.
 */
export function ladderIntervalDays(reviewIndex: number): number {
  const ladder = [1, 3, 7, 14, 30];
  if (reviewIndex < 0) return ladder[0];
  return reviewIndex < ladder.length
    ? ladder[reviewIndex]
    : ladder[ladder.length - 1] * (reviewIndex - ladder.length + 2);
}

/**
 * Spaced review dates from `start` to an `exam` date — the Cepeda et al. 2008
 * "ridgeline": the first gap is a modest fraction of the runway and gaps EXPAND
 * toward the exam, with the last review a day before the sitting. Never a
 * night-before cram (the worst point on the retention curve). Returns ISO dates
 * (date-only, unique, sorted).
 */
export function examRidgelineDates(
  startISO: string,
  examISO: string,
  opts: { sessions?: number; leadDays?: number } = {},
): string[] {
  const sessions = Math.max(2, opts.sessions ?? T.examSessions);
  const lead = Math.max(0, opts.leadDays ?? T.examLeadDays);
  const start = startISO.slice(0, 10);
  const runway = daysFromTo(start, examISO.slice(0, 10));
  if (runway <= 1) return [start];
  // Last review `lead` days before the sitting; gaps expand toward it.
  const span = Math.max(1, Math.round(runway) - lead);
  const out = new Set<string>();
  for (let i = 0; i < sessions; i++) {
    const f = (i / (sessions - 1)) ** 1.5; // denser early, expanding later
    out.add(addDaysISO(start, Math.round(f * span)));
  }
  return [...out].sort();
}
