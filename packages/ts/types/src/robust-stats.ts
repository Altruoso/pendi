/**
 * Robust one-dimensional statistics — the median/MAD family, pure and
 * dependency-free, exported through `@pendi/types` so the API (which computes a
 * comparison series) and the chart (which draws it) can never answer "what is
 * typical here" two different ways. Why a median rather than a mean, the
 * Iglewicz–Hoaglin citation, the seam between the two decision branches, and
 * which sample the comparison feature feeds in: docs/COMPARISONS.md §"The
 * statistics".
 *
 * **Only positive values reach these functions, and NOTHING here can tell
 * absence from zero.** An un-logged day is absence, not a measured zero: a 0
 * left in the sample is far enough from a group's median to be flagged, which
 * brands somebody who simply has not logged yet as the odd one out. Callers
 * filter to `> 0` FIRST.
 *
 * **A comparison is drawn on one of two axes, and one constant does not survive
 * the crossing.** Raw VALUES, or FRACTIONS of each contributor's OWN daily goal
 * ({@link fractionBand}), where 1.0 is a finished day whatever it is measured
 * in. The statistics are identical; what changes is what a DISTANCE means.
 * {@link TIE_ABSOLUTE_FLOOR} is two RAW UNITS, which in fraction space reads as
 * twice anybody's entire day — a floor nothing clears — so it is a parameter
 * ({@link RobustBandOptions.tieAbsoluteFloor}) and fraction mode passes
 * {@link TIE_ABSOLUTE_FLOOR_FRACTION}. {@link TIE_RELATIVE_MARGIN} is
 * dimensionless and carries over untouched, and a caller that passes neither
 * knob gets exactly the behaviour it always had.
 *
 * Every function is total and non-mutating: an empty input gets a defined
 * answer rather than a NaN, and the caller's array is never sorted in place.
 * Inputs are assumed FINITE — a NaN or an Infinity in the sample makes the
 * whole family meaningless, and no amount of guarding here would restore it.
 */

import type { ComparisonBand } from "./comparisons.js";

/**
 * 0.6745 — the standard normal's 0.75 quantile. Dividing by it rescales the MAD
 * into an estimate of σ, so the resulting score is comparable to an ordinary
 * z-score and the 3.5 threshold below means what it looks like it means.
 */
const MAD_SCALE = 0.6745;

/**
 * 1.253314 — √(π/2). For normal data the MEAN absolute deviation is σ·√(2/π),
 * so multiplying by this recovers σ. The constant in Iglewicz & Hoaglin's
 * fallback score, calibrated for deviations measured about the MEDIAN — which is
 * what {@link meanAbsoluteDeviation} returns.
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
 * Fewest values that can carry an outlier verdict. With two numbers each sits
 * exactly as far from their shared median as the other, so ANY flag is
 * arbitrary and the answer below this is "nobody".
 *
 * It bounds the SAMPLE, not the comparison: two people's month of days is one
 * cloud of sixty-odd values, not two. See docs/COMPARISONS.md §"Which sample".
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

/**
 * The FLOOR on a fraction-mode axis top, and so the LOWEST the goal line can
 * sit: at 1.0 of 1.25 it is 80% of the height.
 *
 * **A floor, not a clamp.** Nothing at or below 1.25× a person's own goal is
 * ever drawn off-scale; past that the axis still grows to cover whatever the
 * band judges ORDINARY, so **"the goal line sits at 80%" is the FLOOR CASE, not
 * the rule** — the line is at `1 / max(1.1·h, 1.25)` for `h` the largest
 * ordinary value, and DESCENDS as a group routinely overshoots (45% at 2×, 30%
 * at 3×, 9% at 10×). Read `1 / axisMax`; never assume 80%. The table and the
 * argument are in docs/COMPARISONS.md §"GOAL_HEADROOM_SCALE".
 *
 * **ONE constant, shared rather than restated:** the Today rows' bar headroom IS
 * this export (`todayBar` in app-core's `comparison-view.ts` imports it), so a
 * meter row and a chart line cannot drift apart about where "my whole day" sits.
 * One shared NUMBER, deliberately not one shared geometry — a row pins its tick
 * at 80% of its own reference, the chart's line descends by the table. They
 * agree in the floor case and separate when a group overshoots, which is the
 * axis doing its job; do not "fix" either into the other.
 */
export const GOAL_HEADROOM_SCALE = 1.25;

/**
 * How far past the shared value a log has to sit, as a FRACTION of it, before
 * the tie-majority branch calls it the odd one out. 0.5 means half again.
 *
 * Calibrated to a specified case rather than to legibility: 20-versus-12 must
 * separate, and 20/12 is 1.67×, so any margin at or above 0.667 fails it.
 * Relative rather than absolute because that branch has no spread to scale by.
 * See docs/COMPARISONS.md §"How the tie margins were calibrated", which is also
 * clear about what this cut-off is NOT doing.
 */
export const TIE_RELATIVE_MARGIN = 0.5;

/**
 * …and the smallest ABSOLUTE distance that branch will ever act on, whatever
 * the relative margin works out to: where the shared value is one or two, one
 * glass versus two is noise, not a finding about a person.
 *
 * **It is TWO RAW UNITS — a dimension, not a pure number — so it does not
 * survive a change of units.** In goal-fractions it reads as twice anybody's
 * entire day, which no realistic sample clears, so fraction mode passes
 * {@link TIE_ABSOLUTE_FLOOR_FRACTION} instead and {@link fractionBand} is the
 * only thing that has to remember. docs/COMPARISONS.md §"One constant does not
 * survive the crossing" works the failure through.
 */
export const TIE_ABSOLUTE_FLOOR = 2;

/**
 * The same floor for a sample already divided by each contributor's own goal,
 * where 1.0 is a finished day: a quarter of one's own day apart is noise, more
 * than that is a finding.
 *
 * A quarter rather than a re-derivation of {@link TIE_ABSOLUTE_FLOOR}, which has
 * no fixed size in goal-fractions; what survives the change of units is what the
 * floor is FOR — stopping the relative margin from acting where the shared value
 * is so small that half again of it is nothing. Above a shared value of 0.5 the
 * relative margin is the larger of the two and this never binds at all. See
 * docs/COMPARISONS.md §"How the tie margins were calibrated".
 */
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

/** Raw median absolute deviation — `median(|x − median(xs)|)`, unscaled. The
 *  robust answer to "how spread out is this", and 0 whenever more than half the
 *  sample shares one value. */
export function medianAbsoluteDeviation(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const centre = median(xs);
  return median(xs.map((x) => Math.abs(x - centre)));
}

/** Mean absolute deviation ABOUT THE MEDIAN (not about the mean) — the
 *  measure `MEAN_AD_SCALE` above is calibrated for, and the fallback spread
 *  when the MAD collapses to zero. */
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
 * `1 / (1.253314·p)` with `p` the deviating fraction, so a value one unit away
 * scores what one a thousand units away does, and nobody making up more than
 * about 22.8% of the sample can ever clear 3.5 however extreme they are.
 *
 * Three branches, in order:
 *  1. **MAD > 0** — `0.6745·(x − median) / MAD`, the published score, and the
 *     one that is safe to read as "how unusual is this".
 *  2. **MAD = 0** — `(x − median) / (1.253314·meanAD)`. Published, and subject
 *     to the warning above.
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
 * Which values sit far enough from typical, in either direction, to be the odd
 * one out — index-aligned with the input. The ONLY function here that decides
 * anything.
 *
 * Below {@link MIN_OUTLIER_SAMPLE} values every flag is false. Two branches, and
 * which one runs is decided by the data, not by a knob:
 *
 *  - **MAD > 0** — the sample has real spread, so the modified z-score is
 *    meaningful and `threshold` cuts it off. `[12, 11, 13, 200]` goes here.
 *  - **MAD = 0** — equivalently (exactly, not approximately) a STRICT MAJORITY
 *    sit on the median. There is no spread to scale a score by, so the distance
 *    is judged directly: further than {@link TIE_RELATIVE_MARGIN} of the shared
 *    value away, AND at least {@link TIE_ABSOLUTE_FLOOR} in absolute terms.
 *    `[12, 12, 12, 12, 20]` and `[12, 12, 200]` flag their odd value;
 *    `[12, 12, 13]` flags nothing.
 *
 * `threshold` governs the FIRST branch only; `tieAbsoluteFloor` the SECOND, and
 * it exists only because that default is measured in the sample's own units, so
 * a caller feeding in goal-fractions has to say so (see
 * {@link TIE_ABSOLUTE_FLOOR}). Not a preference knob — {@link fractionBand} is
 * its one intended caller.
 *
 * Symmetric on purpose: an unusually LOW value is flagged too. What a person may
 * be TOLD about themselves is decided by the wire shape, not here —
 * `ComparisonMemberSeries` in ./comparisons.ts surfaces only the high side, and
 * only as a drawing instruction.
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
  /**
   * Smallest absolute distance the TIE-MAJORITY branch will act on. Defaults to
   * {@link TIE_ABSOLUTE_FLOOR}, which is two RAW units, so this exists for the
   * caller whose sample is not in raw units at all — {@link fractionBand} is the
   * only intended one.
   */
  tieAbsoluteFloor?: number;
}

/**
 * The band a comparison chart draws itself around: where the middle is, what
 * range counts as ordinary, and where the axis should stop.
 *
 * `axisMax` covers every ORDINARY value plus headroom, and deliberately not the
 * outliers — that is the entire point: a single twenty-glass day must not
 * rescale everyone else's twelve into the floor of the chart, so `hasOutliers`
 * tells the renderer to clamp it at the ceiling with a marker instead. That flag
 * asks specifically whether anything sits ABOVE `axisMax`, which is not the same
 * question as "did anything get flagged": an unusually LOW value is inside the
 * axis already. `low`/`high` are the smallest and largest ORDINARY values — real
 * observations, never a MAD-derived interval. `center` is the median of the
 * WHOLE sample, the same reference the flags were judged against; recomputing it
 * on the survivors would centre the chart on one number while the verdicts were
 * decided by another.
 *
 * Stamped `axis: 'value'` — these numbers are in the sample's own units.
 * {@link fractionBand} is the other reading, and the stamp is what stops a chart
 * drawing one as the other.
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
    axis: "value",
  };
}

/**
 * The same band over a sample already divided by each contributor's own daily
 * goal, so 1.0 is a finished day whatever it is measured in and eight of twelve
 * cups sits where three of eight litres does. **The caller normalises** — using
 * `memberCriterion` in ./comparisons.ts to resolve each member's own goal — and
 * filters to positive values exactly as value mode requires; this function only
 * does the statistics.
 *
 * Both knobs are recalibration rather than preference: `minSpan` is
 * {@link GOAL_HEADROOM_SCALE}, so the goal line is on the chart even when nobody
 * has come near it, and `tieAbsoluteFloor` is
 * {@link TIE_ABSOLUTE_FLOOR_FRACTION}, because the raw floor is two UNITS and
 * would read here as twice anybody's whole day. There is deliberately no
 * `target`: in fraction space the goal IS 1.0 for everyone, and a raw number on
 * a normalised axis is the exact confusion the `axis` stamp prevents.
 *
 * **The band it returns is computed and deliberately NOT DRAWN** — see
 * `ComparisonBand` in ./comparisons.ts. It is computed because the trimming is
 * what keeps one wild day from setting `axisMax`.
 *
 * **`aboveAxis` needs no second statistic, and the authoritative computation is
 * `median(raw)/g`** — the member's own `typical`, already on the wire, divided
 * by their own `goal`. Scale-equivariance holds only **up to floating-point
 * rounding** (`[25, 7]` at `g = 0.3` lands one ULP apart), so anything
 * recomputing the median over normalised values can disagree in the last bit and
 * flip a verdict sitting that close to `axisMax`. Divide the `typical`; do not
 * re-median.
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
