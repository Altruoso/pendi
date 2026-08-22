/**
 * Robust one-dimensional statistics — the median/MAD family, pure and
 * dependency-free, exported through `@pendi/types` so the API that computes a
 * comparison series and the chart that draws it can never answer "what is
 * typical here" two different ways. The choices are argued in
 * docs/COMPARISONS.md §"The statistics".
 *
 * **Callers filter to `> 0` FIRST: nothing here can tell absence from zero.** An
 * un-logged day is absence, and a 0 left in the sample sits far enough from a
 * group's median to be flagged — branding somebody who simply has not logged yet
 * as the odd one out.
 *
 * **Inputs are assumed FINITE.** A NaN or an Infinity makes the whole family
 * meaningless and no guarding here would restore it. Otherwise every function is
 * total and non-mutating: an empty input gets a defined answer, and the caller's
 * array is never sorted in place.
 */

import type { ComparisonBand } from "./comparisons.js";

/** The standard normal's 0.75 quantile — rescales the MAD into an estimate of σ,
 *  so the score is comparable to an ordinary z-score and
 *  {@link MODIFIED_Z_THRESHOLD} means what it looks like it means. */
const MAD_SCALE = 0.6745;

/** √(π/2) — recovers σ from the MEAN absolute deviation, calibrated for
 *  deviations measured about the MEDIAN, which is what
 *  {@link meanAbsoluteDeviation} returns. */
const MEAN_AD_SCALE = 1.253314;

/** Iglewicz–Hoaglin's published cut-off. Exported because the API decides who is
 *  far from typical and the chart decides how to draw them, and a threshold
 *  living in only one of them would let the two disagree about one person. */
export const MODIFIED_Z_THRESHOLD = 3.5;

/** Fewest values that can carry an outlier verdict — with two, each sits exactly
 *  as far from their shared median as the other, so any flag is arbitrary. It
 *  bounds the SAMPLE, not the comparison: two people's month of days is one
 *  cloud of sixty-odd values, not two. */
export const MIN_OUTLIER_SAMPLE = 3;

/** Room the axis keeps above the largest ordinary value, as a fraction. */
const AXIS_HEADROOM = 0.1;

/** The smallest axis top {@link robustBand} will ever report — an axis of zero
 *  height cannot be drawn at all. */
const DEFAULT_MIN_SPAN = 1;

/**
 * The FLOOR on a fraction-mode axis top, and so the LOWEST the goal line can
 * sit.
 *
 * **A floor, not a clamp, so "the goal line sits at 80%" is the FLOOR CASE and
 * not the rule.** The line is at `1 / max(1.1·h, 1.25)` for `h` the largest
 * ordinary value, and DESCENDS as a group routinely overshoots. **Read
 * `1 / axisMax`; never assume 80%.** docs/COMPARISONS.md §"GOAL_HEADROOM_SCALE"
 * has the table.
 *
 * app-core's `comparison-view.ts` imports this same NUMBER for the Today rows'
 * bar headroom — deliberately not the same GEOMETRY, since a row pins its tick
 * at 80% of its own reference while the chart's line descends. They agree in the
 * floor case and separate when a group overshoots; do not "fix" either into the
 * other.
 */
export const GOAL_HEADROOM_SCALE = 1.25;

/** How far past the shared value a log must sit, as a FRACTION of it, before the
 *  tie-majority branch calls it the odd one out. Dimensionless, so it carries
 *  across both axes untouched. docs/COMPARISONS.md §"How the tie margins were
 *  calibrated". */
export const TIE_RELATIVE_MARGIN = 0.5;

/**
 * …and the smallest ABSOLUTE distance that branch will act on, whatever the
 * relative margin works out to — where the shared value is one or two, one glass
 * versus two is noise, not a finding about a person.
 *
 * **It is TWO RAW UNITS — a dimension, not a pure number — so it does not
 * survive a change of units.** In goal-fractions it reads as twice anybody's
 * entire day, a floor nothing clears, which is why it is a parameter
 * ({@link RobustBandOptions.tieAbsoluteFloor}) and {@link fractionBand} passes
 * {@link TIE_ABSOLUTE_FLOOR_FRACTION} instead.
 */
export const TIE_ABSOLUTE_FLOOR = 2;

/** The same floor for a sample already divided by each contributor's own goal,
 *  where 1.0 is a finished day. A fresh number rather than a re-derivation of
 *  {@link TIE_ABSOLUTE_FLOOR}, which has no fixed size in goal-fractions: what
 *  survives the change of units is what the floor is FOR, not its size. */
export const TIE_ABSOLUTE_FLOOR_FRACTION = 0.25;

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

/** Raw median absolute deviation — `median(|x − median(xs)|)`, unscaled. 0
 *  whenever more than half the sample shares one value. */
export function medianAbsoluteDeviation(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const centre = median(xs);
  return median(xs.map((x) => Math.abs(x - centre)));
}

/** Mean absolute deviation ABOUT THE MEDIAN (not about the mean) — the measure
 *  {@link MEAN_AD_SCALE} is calibrated for, and the fallback spread when the MAD
 *  collapses to zero. */
export function meanAbsoluteDeviation(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const centre = median(xs);
  return xs.reduce((sum, x) => sum + Math.abs(x - centre), 0) / xs.length;
}

/**
 * Iglewicz–Hoaglin modified z-scores, index-aligned with the input — the
 * textbook statistic, including the fallback the textbook specifies.
 *
 * **Do not decide anything with the MAD = 0 branch; use {@link outlierFlags}.**
 * That branch is magnitude-blind: every deviator's score collapses to
 * `1 / (MEAN_AD_SCALE·p)` with `p` the deviating fraction, so a value one unit
 * away scores what one a thousand units away does, and nobody making up more
 * than about 22.8% of the sample can clear 3.5 however extreme they are.
 *
 * All values identical scores every point 0 rather than dividing by zero.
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
 * Which values sit far enough from typical, in either direction, to be the odd
 * one out — index-aligned with the input, and the ONLY function here that
 * decides anything. Below {@link MIN_OUTLIER_SAMPLE} values every flag is false.
 *
 * Which of the two branches runs is decided by the DATA, not by a knob: with
 * real spread the modified z-score is meaningful and `threshold` cuts it off;
 * with MAD = 0 — equivalently, a STRICT MAJORITY sitting on the median — there
 * is no spread to scale by, so distance is judged directly against
 * {@link TIE_RELATIVE_MARGIN} and {@link TIE_ABSOLUTE_FLOOR}. `threshold`
 * governs the first branch only, `tieAbsoluteFloor` the second.
 *
 * **Symmetric on purpose: an unusually LOW value is flagged too.** What a person
 * may be TOLD about themselves is decided by the wire shape, not here —
 * `ComparisonMemberSeries` surfaces only the high side, and only as a drawing
 * instruction.
 */
export function outlierFlags(
  xs: readonly number[],
  threshold: number = MODIFIED_Z_THRESHOLD,
  tieAbsoluteFloor: number = TIE_ABSOLUTE_FLOOR,
): boolean[] {
  if (xs.length < MIN_OUTLIER_SAMPLE) return xs.map(() => false);
  const centre = median(xs);
  const mad = medianAbsoluteDeviation(xs);
  if (mad > 0) {
    return xs.map(
      (x) => Math.abs((MAD_SCALE * (x - centre)) / mad) > threshold,
    );
  }
  // A negative or non-finite floor is not something any caller means to ask
  // for, and a NaN here would silently flag nobody at all. Zero IS meaningful —
  // it asks for the relative margin alone — so it is honoured.
  const floor =
    Number.isFinite(tieAbsoluteFloor) && tieAbsoluteFloor >= 0
      ? tieAbsoluteFloor
      : TIE_ABSOLUTE_FLOOR;
  const margin = Math.max(TIE_RELATIVE_MARGIN * Math.abs(centre), floor);
  return xs.map((x) => Math.abs(x - centre) > margin);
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
  /** Smallest absolute distance the TIE-MAJORITY branch will act on. The default
   *  is two RAW units, so this exists for the caller whose sample is not in raw
   *  units at all — {@link fractionBand} is the only intended one. */
  tieAbsoluteFloor?: number;
}

/**
 * The band a comparison chart draws itself around: where the middle is, what
 * range counts as ordinary, and where the axis should stop.
 *
 * **`axisMax` covers every ORDINARY value plus headroom and deliberately not the
 * outliers**, so a single twenty-glass day cannot rescale everyone else's twelve
 * into the floor of the chart; `hasOutliers` tells the renderer to clamp it at
 * the ceiling instead. That flag asks whether anything sits ABOVE `axisMax`,
 * which is NOT the same question as "did anything get flagged" — an unusually
 * low value is inside the axis already.
 *
 * `low`/`high` are real observations, never a MAD-derived interval. `center` is
 * the median of the WHOLE sample, the same reference the flags were judged
 * against; recomputing it on the survivors would centre the chart on one number
 * while the verdicts were decided by another.
 *
 * Stamped `axis: 'value'`, which is what stops a chart drawing one reading as
 * the other.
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
      axis: "value",
    };
  }

  const center = median(xs);
  const flags = outlierFlags(xs, opts.threshold, opts.tieAbsoluteFloor);
  const ordinary = xs.filter((_, i) => !flags[i]);
  // Never empty in practice — a sample's own median always scores 0, so it
  // survives every threshold. Guarded anyway so a non-finite input (which the
  // contract forbids) degrades to a band instead of an Infinity.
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
    axis: "value",
  };
}

/**
 * The same band over a sample already divided by each contributor's own daily
 * goal, so 1.0 is a finished day whatever it is measured in. **The CALLER
 * normalises** (with `memberCriterion` in ./comparisons.ts) and filters to
 * positive values exactly as value mode requires; this only does the statistics.
 *
 * There is deliberately no `target`: in fraction space the goal IS 1.0 for
 * everyone, and a raw number on a normalised axis is the confusion the `axis`
 * stamp exists to prevent.
 *
 * **The band it returns is computed and deliberately NOT DRAWN** (see
 * `ComparisonBand`) — computed because the trimming is what keeps one wild day
 * from setting `axisMax`.
 *
 * **The authoritative `aboveAxis` computation is `median(raw)/g`** — the
 * member's own `typical` divided by their own `goal`. Scale-equivariance holds
 * only up to floating-point rounding (`[25, 7]` at `g = 0.3` lands one ULP
 * apart), so re-medianing normalised values can disagree in the last bit and
 * flip a verdict sitting close to `axisMax`. **Divide the `typical`; do not
 * re-median.**
 */
export function fractionBand(xs: readonly number[]): ComparisonBand {
  return {
    ...robustBand(xs, {
      minSpan: GOAL_HEADROOM_SCALE,
      tieAbsoluteFloor: TIE_ABSOLUTE_FLOOR_FRACTION,
    }),
    axis: "fraction",
  };
}
