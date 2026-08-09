/**
 * Robust one-dimensional statistics — the median/MAD family, pure and
 * dependency-free, exported through `@pendi/types` so the API (which computes a
 * comparison series) and the chart (which draws it) can never answer "what is
 * typical here" two different ways.
 *
 * **Why not a mean and a standard deviation.** Both are dragged by the very
 * values a comparison is most likely to contain. Four friends log twelve
 * glasses of water and one logs twenty: the mean moves to 13.6 and the standard
 * deviation inflates, so the twenty looks ordinary, the axis stretches to fit
 * it, and everybody's twelve is drawn as the floor of the chart. The median
 * does not move at all, and the MAD only notices the twenty as the distance it
 * actually is. That is the whole reason this module exists — the shared picture
 * has to stay legible for the people who are NOT the extreme.
 *
 * The rule is Iglewicz & Hoaglin's modified z-score (NIST/SEMATECH e-Handbook
 * §1.3.5.17), with their own MAD-is-zero fallback. That fallback is not an edge
 * case here: identical logs are the NORMAL shape of a small comparison (five
 * people, four of them on twelve), and a raw MAD of zero would otherwise make
 * every score infinite or undefined.
 *
 * **Only positive values reach these functions.** An un-logged day is absence,
 * not a measured zero, and folding those zeros in would drag every centre
 * toward "did not log". Callers filter first. There is precedent: the tracker
 * heatmap's `stats()` (`packages/ts/widgets/src/lib/impl/heatmap/cells.ts`) has
 * always computed over the positive days for exactly this reason.
 *
 * Every function is total and non-mutating: an empty input gets a defined
 * answer rather than a NaN, and the caller's array is never sorted in place.
 * Inputs are assumed FINITE — a NaN or an Infinity in the sample makes the
 * whole family meaningless, and no amount of guarding here would restore it.
 */

import type { ComparisonBand } from "./index.js";

/**
 * 0.6745 — the standard normal's 0.75 quantile. Dividing by it rescales the MAD
 * into an estimate of σ, so the resulting score is comparable to an ordinary
 * z-score and the 3.5 threshold below means what it looks like it means.
 */
const MAD_SCALE = 0.6745;

/**
 * 1.253314 — √(π/2). For normal data the MEAN absolute deviation is σ·√(2/π),
 * so multiplying by this recovers σ from the mean deviation. This is the
 * constant in Iglewicz & Hoaglin's fallback score, and it is calibrated for
 * deviations measured about the MEDIAN, which is what
 * {@link meanAbsoluteDeviation} returns.
 */
const MEAN_AD_SCALE = 1.253314;

/**
 * The published cut-off for the modified z-score: past 3.5 a point is labelled
 * an outlier. Exported because the API decides who is far from typical and the
 * chart decides how to draw them, and a threshold that lived in only one of
 * them would let the two disagree about the same person.
 */
export const MODIFIED_Z_THRESHOLD = 3.5;

/**
 * Fewest values that can carry an outlier verdict.
 *
 * With two numbers each sits exactly as far from their shared median as the
 * other does, so ANY flag is arbitrary — one of two friends would be declared
 * unusual purely by being the larger. Below this the answer is "nobody",
 * which is why a friend comparison (exactly two people) never marks anyone.
 */
export const MIN_OUTLIER_SAMPLE = 3;

/**
 * How much room the axis keeps above the largest ordinary value, as a fraction.
 * Enough that the tallest bar is not welded to the ceiling, small enough that
 * the chart still reads as full.
 */
const AXIS_HEADROOM = 0.1;

/**
 * The smallest axis top {@link robustBand} will ever report. An axis of zero
 * height cannot be drawn at all, and every metric a comparison can carry —
 * glasses, visits, minutes — has 1 as its smallest meaningful ceiling.
 */
const DEFAULT_MIN_SPAN = 1;

/** The middle value (mean of the middle two when the count is even); 0 for an
 *  empty sample, which is the only non-NaN answer available. */
export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  // A COPY: sorting the caller's array in place is a real bug — the values
  // arrive in day order, and callers keep reading them afterwards.
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Raw median absolute deviation — `median(|x − median(xs)|)`, unscaled. The
 *  robust answer to "how spread out is this", and 0 whenever more than half the
 *  sample shares one value. */
export function medianAbsoluteDeviation(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const centre = median(xs);
  return median(xs.map((x) => Math.abs(x - centre)));
}

/** Mean absolute deviation ABOUT THE MEDIAN (not about the mean) — the
 *  measure {@link MEAN_AD_SCALE} is calibrated for, and the fallback spread
 *  when the MAD collapses to zero. */
export function meanAbsoluteDeviation(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const centre = median(xs);
  return xs.reduce((sum, x) => sum + Math.abs(x - centre), 0) / xs.length;
}

/**
 * Iglewicz–Hoaglin modified z-scores, index-aligned with the input.
 *
 * Three branches, in order:
 *  1. **MAD > 0** — `0.6745·(x − median) / MAD`, the published score.
 *  2. **MAD = 0** — the majority of the sample shares one value, so the MAD
 *     carries no information. Fall back to `(x − median) / (1.253314·meanAD)`.
 *     This is the ordinary case for a small comparison, not a rescue path.
 *  3. **Both 0** — every value is identical. Nothing deviates from anything, so
 *     every score is exactly 0 rather than a division by zero.
 */
export function modifiedZScores(xs: readonly number[]): number[] {
  if (xs.length === 0) return [];
  const centre = median(xs);
  const mad = medianAbsoluteDeviation(xs);
  if (mad > 0) return xs.map((x) => (MAD_SCALE * (x - centre)) / mad);
  const meanAd = meanAbsoluteDeviation(xs);
  if (meanAd > 0) return xs.map((x) => (x - centre) / (MEAN_AD_SCALE * meanAd));
  return xs.map(() => 0);
}

/**
 * Which values sit further than `threshold` from typical, in either direction,
 * index-aligned with the input.
 *
 * Below {@link MIN_OUTLIER_SAMPLE} values every flag is false — see that
 * constant for why two numbers cannot produce a non-arbitrary verdict.
 *
 * One property worth knowing before trusting a small sample: on the MAD-zero
 * fallback, a LONE different value among `n` identical ones scores `n/1.253314`
 * regardless of how far away it is, so it clears 3.5 from five values up and
 * never below that. Twelve, twelve, twelve, two hundred is three ordinary logs
 * and one enormous one, and this returns all-false — deliberately. Four points
 * is not enough evidence to call one of them unusual, and the alternative is a
 * rule that brands somebody the odd one out of a group of four.
 */
export function outlierFlags(
  xs: readonly number[],
  threshold: number = MODIFIED_Z_THRESHOLD,
): boolean[] {
  if (xs.length < MIN_OUTLIER_SAMPLE) return xs.map(() => false);
  return modifiedZScores(xs).map((z) => Math.abs(z) > threshold);
}

/** Knobs for {@link robustBand}. All optional; the defaults are the ones the
 *  comparison chart uses. */
export interface RobustBandOptions {
  /** Modified-z cut-off. Defaults to {@link MODIFIED_Z_THRESHOLD}. */
  threshold?: number;
  /** A shared daily goal. The axis never ends below its own goal line. */
  target?: number;
  /** Floor for the axis top, so a flat or empty sample still has a drawable
   *  axis. Non-positive and non-finite values fall back to the default — a
   *  zero-height axis is not something any caller means to ask for. */
  minSpan?: number;
}

/**
 * The band a comparison chart draws itself around: where the middle is, what
 * range counts as ordinary, and where the axis should stop.
 *
 * `axisMax` covers every ORDINARY value plus headroom, and deliberately not the
 * outliers — that is the entire point. A single twenty-glass day must not
 * rescale everyone else's twelve into the floor of the chart, so the axis stays
 * where the data lives and `hasOutliers` tells the renderer to draw the twenty
 * clamped at the ceiling with a marker instead of stretching to meet it.
 *
 * `hasOutliers` asks specifically whether anything sits ABOVE `axisMax`, which
 * is not the same question as "did anything get flagged": an unusually LOW
 * value is inside the axis already and needs no special drawing. `low`/`high`
 * are the smallest and largest ORDINARY values — real observations, never a
 * MAD-derived interval, which could otherwise paint a band across values
 * nobody logged.
 *
 * `center` is the median of the WHOLE sample, the same reference the flags were
 * judged against. Recomputing it on the survivors would leave the chart centred
 * on one number while the outlier verdicts were decided by another.
 */
export function robustBand(
  xs: readonly number[],
  opts: RobustBandOptions = {},
): ComparisonBand {
  const minSpan =
    typeof opts.minSpan === "number" &&
    Number.isFinite(opts.minSpan) &&
    opts.minSpan > 0
      ? opts.minSpan
      : DEFAULT_MIN_SPAN;
  const target =
    typeof opts.target === "number" &&
    Number.isFinite(opts.target) &&
    opts.target > 0
      ? opts.target
      : 0;

  if (xs.length === 0) {
    // Nobody has logged anything yet. Still a drawable, honest axis: the goal
    // line if there is one, otherwise the floor.
    return {
      center: 0,
      low: 0,
      high: 0,
      axisMax: Math.max(target, minSpan),
      hasOutliers: false,
    };
  }

  const center = median(xs);
  const flags = outlierFlags(xs, opts.threshold);
  const ordinary = xs.filter((_, i) => !flags[i]);
  // Never empty in practice — a sample's own median always scores 0, so it
  // survives every threshold, and below MIN_OUTLIER_SAMPLE nothing is flagged
  // at all. Guarded anyway so a non-finite input (which the contract forbids)
  // degrades to a band instead of an Infinity.
  const kept = ordinary.length > 0 ? ordinary : xs;

  let low = kept[0];
  let high = kept[0];
  for (const v of kept) {
    if (v < low) low = v;
    if (v > high) high = v;
  }

  const axisMax = Math.max(high * (1 + AXIS_HEADROOM), target, minSpan);
  return {
    center,
    low,
    high,
    axisMax,
    hasOutliers: xs.some((v) => v > axisMax),
  };
}
