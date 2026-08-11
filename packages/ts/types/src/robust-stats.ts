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
 * **The decision rule has TWO branches, and the second one is the common case.**
 * {@link outlierFlags} is the only function that decides anything:
 *
 *  - **Real spread (MAD > 0)** — Iglewicz & Hoaglin's modified z-score
 *    (NIST/SEMATECH e-Handbook §1.3.5.17), cut off at 3.5.
 *  - **A tie majority (MAD = 0)** — a strict majority of the sample sit on
 *    EXACTLY the same value. That is not a rare degeneracy here, it is the
 *    normal shape of a small comparison, and the published mean-deviation
 *    fallback cannot serve it: that score works out to `1 / (1.253314·p)`,
 *    where `p` is the fraction of the sample that deviates, so it is blind to
 *    HOW FAR the deviation goes. Twelve, twelve, two hundred scores the same
 *    2.39 as twelve, twelve, thirteen, and no amount of extra data moves it —
 *    three members logging 12 a day and one logging 200 a day for a month still
 *    scores 3.19 and flags nobody, leaving an axis of 220 and everybody's
 *    twelve drawn at 5% of the chart. So this branch measures the distance
 *    directly instead: a value more than {@link TIE_RELATIVE_MARGIN} away from
 *    the shared value (with a small absolute floor, so one glass versus two is
 *    never a finding) is the odd one out.
 *
 * `modifiedZScores` still implements the textbook rule including its fallback,
 * because it is a named, citable statistic — but read its warning before using
 * it to decide anything.
 *
 * **The seam between those two branches is real, and a verdict near it is worth
 * less than one far from it.** `[8, 8, 8, 8, 13]` flags the 13: the majority
 * tie exactly, so the tie branch runs and 13 is more than half again past 8.
 * `[8, 7, 9, 8, 13]` does not flag it: one glass of jitter in the majority puts
 * the MAD at 1, which sends the same sample down the z branch, where 13 scores
 * 3.37 against a 3.5 cut-off. Same story, opposite answers, and the tie branch
 * is the more eager of the two.
 *
 * That discontinuity is inherent to Iglewicz–Hoaglin — a rule that switches
 * estimator when the MAD hits zero has a seam wherever the MAD hits zero, and
 * this module inherited it rather than introducing it. It is written down here
 * because a reader deciding how much to trust a marginal flag needs to know
 * that a sample sitting on the seam could have gone either way, and that the
 * confident cases (a 200 among 12s; a quiet week) are nowhere near it.
 *
 * **Only positive values reach these functions, and NOTHING here can tell
 * absence from zero.** An un-logged day is absence, not a measured zero: a 0
 * left in the sample is treated as a value, and among a group logging twelve it
 * is far enough from the median to be flagged — branding somebody who simply
 * has not logged yet as the odd one out. Callers filter to `> 0` FIRST. There
 * is precedent: the tracker heatmap's `stats()`
 * (`packages/ts/widgets/src/lib/impl/heatmap/cells.ts`) has always computed
 * over the positive days for exactly this reason.
 *
 * **Which sample the comparison feature feeds in** — stated here because two
 * readings draw materially different charts:
 *
 *  - {@link robustBand} takes the per-(participant, day) CLOUD of positive
 *    values across every accepted PARTICIPANT and the whole window.
 *    `ComparisonBand` and `ComparisonOutlierPoint` both come from that one
 *    call. Not every member: a comparison's WATCHERS bind nothing and have no
 *    days, so they are absent from the sample entirely and cannot move the
 *    centre, the band edges or the axis (see `ComparisonMemberKind`).
 *  - A participant's own summary is compared against the resulting band
 *    (`typical > axisMax`), not scored against the other participants. There is
 *    no second outlier verdict over their typicals: a per-person label is the
 *    one thing this module must not hand a social feature, so the wire carries
 *    only the drawing fact (`ComparisonMemberSeries.aboveAxis`).
 *
 * **THERE ARE TWO AXES, AND ONE OF THE CONSTANTS DOES NOT SURVIVE THE CROSSING.**
 * A comparison is drawn either in raw VALUES — everybody's numbers on one axis,
 * which only means something when everybody is counting the same thing — or in
 * FRACTIONS of each contributor's OWN daily goal ({@link fractionBand}), where
 * 1.0 is a finished day whatever that day is measured in, so eight of twelve
 * cups sits exactly where three of eight litres does and neither was converted
 * into the other. The statistics are identical; what changes is what a DISTANCE
 * means. {@link TIE_ABSOLUTE_FLOOR} is two RAW UNITS, and in fraction space
 * that reads as twice anybody's entire day — a floor nothing clears, which
 * silently un-flags the very sample it was calibrated for. So the floor is a
 * parameter ({@link RobustBandOptions.tieAbsoluteFloor}) and fraction mode
 * passes {@link TIE_ABSOLUTE_FLOOR_FRACTION}. {@link TIE_RELATIVE_MARGIN} is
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
 * unusual purely by being the larger. Below this the answer is "nobody".
 *
 * This bounds the SAMPLE, not the comparison. A two-person comparison feeds a
 * month of both people's days into one cloud — sixty-odd values, not two — so a
 * friend's enormous Saturday is clamped and marked there exactly as it would be
 * in a circle. What the constant rules out is a verdict drawn from two numbers,
 * whoever they belong to.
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
 * sit: at 1.0 of 1.25 it is 80% of the height, leaving a fifth of the chart for
 * the ordinary overshoot above it.
 *
 * **A floor, not a clamp, and the difference is the whole argument.** Nothing at
 * or below 1.25× a person's own goal is ever drawn off-scale, so somebody who
 * reliably lands at 105–115% keeps their entire line; past that the axis still
 * grows to cover whatever the band judges ORDINARY, by the same headroom rule
 * value mode uses, and only the extraordinary is clamped with a marker. Clamping
 * at exactly 1.0 was the alternative and it costs that person their line and
 * hands them a badge most days — scorekeeping about one member dressed up as
 * chart furniture, which is the reading `ComparisonOutlierPoint` in ./index.ts
 * already refuses.
 *
 * **So "the goal line sits at 80%" is the FLOOR CASE, not the rule, and three
 * surfaces are going to read that figure.** The axis is
 * `max(1.1 · h, GOAL_HEADROOM_SCALE)` for `h` the largest ORDINARY value, so
 * the line sits at `1 / max(1.1·h, 1.25)` of the height and DESCENDS as a group
 * routinely overshoots:
 *
 * | ordinary day | goal line at |
 * | ------------ | ------------ |
 * | at or under the goal | 80% |
 * | 2× the goal  | 45%          |
 * | 3× the goal  | 30%          |
 * | 10× the goal | 9%           |
 *
 * That descent is intended, and pinning the line at 80% regardless would be
 * worse in exactly the way decision 1 rejected: it would mean the axis stops at
 * 1.25 whatever people log, so a group whose ordinary day is twice their goals
 * has every one of its members clamped and marked, every day. Better a low line
 * and everybody's real shape than a tidy line and a chart of badges. It also
 * mirrors value mode, where `axisMax` has always grown to fit the ordinary
 * values and let `target` fall where it falls — one rule, two units.
 *
 * **ONE constant, shared rather than restated.** The Today rows' bar headroom
 * IS this export — `todayBar` in app-core's `comparison-view.ts` imports it —
 * so a meter row and a chart line cannot drift apart about where "my whole day"
 * sits. That is why it is exported at all: two literals typed to agree on the
 * day they are written are still two things somebody can move one of, and a row
 * and a line giving different answers to one question on the same screen is the
 * failure this prevents by construction rather than by vigilance.
 *
 * **One shared NUMBER, deliberately not one shared geometry**, and the two
 * surfaces read it differently on purpose. A row's track is its own reference
 * times this scale, so its tick is pinned at `v / (v · 1.25)` — 80% of every
 * row, whatever that row's denominator is, which is what lets a column of
 * PERSONAL denominators still line up. The chart's axis is a FLOOR of this
 * scale that grows past it to cover whatever the band judges ordinary, so its
 * goal line STARTS at that same 80% and descends by the table above. The two
 * agree in the floor case and separate when a group routinely overshoots —
 * which is the axis doing its job, not a misalignment to be repaired. Same
 * headroom, one fixed and one a floor; do not "fix" either into the other.
 */
export const GOAL_HEADROOM_SCALE = 1.25;

/**
 * How far past the shared value a log has to sit, as a FRACTION of it, before
 * the tie-majority branch calls it the odd one out. 0.5 means half again.
 *
 * **The number is calibrated to a specified case, not derived from legibility.**
 * The requirement of record is "if someone logs 20 glasses of water, and others
 * all have 12, the outlier should display separately" — so 20-versus-12 is the
 * boundary that must separate, and 20/12 is 1.67×. Any margin at or above
 * 0.667 stops flagging it. A larger cut-off was considered and rejected for
 * exactly that reason: 2.5× would read better as "obviously extreme", and it
 * would fail the case the feature was asked for.
 *
 * Be clear about what this cut-off is NOT doing, because the module header's
 * argument does not reach it. Legibility is why the mechanism exists — it is
 * what stops a 200 among 12s flattening everybody — but at 1.67× nothing is
 * flattened: twelve against an axis that stretched to hold the twenty is 60%
 * of the height, 55% once headroom is added, which is a perfectly readable
 * chart. At this margin the flag is not rescuing anyone's bar; it is a
 * statement that one person's day is a different kind of day. That is a product
 * judgement, and the product owner made it.
 *
 * Relative rather than absolute because the branch has no spread to scale by —
 * the whole majority sits on one number — and a fixed distance would mean
 * wildly different things for glasses of water and minutes of practice.
 */
export const TIE_RELATIVE_MARGIN = 0.5;

/**
 * …and the smallest ABSOLUTE distance that branch will ever act on, whatever
 * the relative margin works out to. Where the shared value is one or two, half
 * again is a difference of a single unit, and one glass versus two is noise,
 * not a finding about a person.
 *
 * **It is TWO RAW UNITS — a dimension, not a pure number — so it does not
 * survive a change of units.** Divide a sample by each person's own goal and
 * this constant reads as "twice anybody's entire day", which no realistic
 * sample clears. The developer's own twenty-among-twelves normalises to
 * `[1, 1, 1.67]`: a distance of 0.67 against a floor of 2, so nothing is
 * flagged, the axis stretches to 1.837 to cover the 1.67, and everybody who
 * simply finished their day is drawn at 54% of a chart whose goal line was
 * meant to sit at 80%. That is precisely the failure this module exists to
 * prevent, reintroduced by carrying a units-bearing constant across a change of
 * units. Fraction mode passes {@link TIE_ABSOLUTE_FLOOR_FRACTION} instead, and
 * {@link fractionBand} is the only thing that has to remember.
 */
export const TIE_ABSOLUTE_FLOOR = 2;

/**
 * The same floor for a sample already divided by each contributor's own goal,
 * where 1.0 is a finished day: a quarter of one's own day apart is noise, more
 * than that is a finding.
 *
 * A quarter rather than a re-derivation of {@link TIE_ABSOLUTE_FLOOR}, because
 * there is nothing to re-derive — the raw floor is two glasses, two minutes,
 * two visits, and none of those has a fixed size in goal-fractions. What
 * survives the change of units is what the floor is FOR: stopping the relative
 * margin from acting where the shared value is so small that half again of it
 * is nothing. In fraction space that is a group whose ordinary day lands far
 * below their goals — everybody around 0.3, where
 * {@link TIE_RELATIVE_MARGIN} alone would make 0.5 the odd one out for having a
 * slightly better week.
 *
 * Above a shared value of 0.5 the relative margin is the larger of the two and
 * this constant never binds at all, which covers every group that is roughly
 * finishing its days — including the `[1, 1, 1.67]` above, where the margin is
 * 0.5 and the 1.67 is flagged on distance, exactly as its raw form is.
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
 *  measure {@link MEAN_AD_SCALE} is calibrated for, and the fallback spread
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
 * That branch is magnitude-blind: for a sample where a majority share the
 * median exactly, every deviator's score collapses to `1 / (1.253314·p)` with
 * `p` the deviating fraction, so it says the same thing about a value one unit
 * away as about one a thousand units away, and nobody who makes up more than
 * about 22.8% of the sample can ever clear 3.5 however extreme they are.
 * `outlierFlags` measures that case directly instead.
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
 * Below {@link MIN_OUTLIER_SAMPLE} values every flag is false: see that
 * constant for why two numbers cannot produce a non-arbitrary verdict.
 *
 * Two branches, and which one runs is decided by the data, not by a knob:
 *
 *  - **MAD > 0** — the sample has real spread, so the modified z-score is
 *    meaningful and `threshold` cuts it off. `[12, 11, 13, 200]` goes here.
 *  - **MAD = 0** — equivalently (and this is exact, not approximate) a STRICT
 *    MAJORITY of the sample sit on the median exactly. There is no spread to
 *    scale a score by, so the distance is judged directly: further than
 *    {@link TIE_RELATIVE_MARGIN} of the shared value away, and at least
 *    {@link TIE_ABSOLUTE_FLOOR} away in absolute terms. `[12, 12, 12, 12, 20]`
 *    and `[12, 12, 200]` both go here and both flag their odd value;
 *    `[12, 12, 13]` goes here and flags nothing, because a glass either way is
 *    not a finding about a person.
 *
 * `threshold` governs the FIRST branch only — it is a z-score cut-off, and the
 * tie branch has no z-score to cut. `tieAbsoluteFloor` governs the SECOND
 * branch only, and exists for exactly one reason: the default is measured in
 * the sample's own units, so a caller feeding in a sample that has been
 * normalised into goal-fractions has to say so or the floor means something
 * else entirely (see {@link TIE_ABSOLUTE_FLOOR}). It is not a preference knob —
 * {@link fractionBand} is its only intended caller. {@link TIE_RELATIVE_MARGIN}
 * stays an exported constant with no parameter beside it, because it is
 * dimensionless and means the same thing on both axes.
 *
 * Symmetric on purpose: an unusually LOW value is flagged too. That is the
 * correct maths, and the place to decide what a person may be TOLD about
 * themselves is the wire shape, not here — `ComparisonMemberSeries` surfaces
 * only the high side, and only as a drawing instruction.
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
   * {@link TIE_ABSOLUTE_FLOOR}, which is two RAW units — so this exists for the
   * caller whose sample is not in raw units at all. See
   * {@link outlierFlags}; {@link fractionBand} is the only intended caller.
   */
  tieAbsoluteFloor?: number;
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
 *
 * The band it returns is stamped `axis: 'value'`: these numbers are in the
 * sample's own units, whatever those are. {@link fractionBand} is the other
 * reading, and the stamp is what stops a chart drawing one as the other.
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
 * goal — the shape a comparison takes when everybody drawn has a criterion of
 * their own and their units do not agree.
 *
 * 1.0 is a finished day, whatever that day is measured in, so eight of twelve
 * cups and three of eight litres are the same height and neither was converted
 * into the other. **The caller normalises**, using `memberCriterion` in
 * ./index.ts to resolve each member's own goal, and filters to positive values
 * exactly as value mode requires; this function only does the statistics.
 *
 * Two knobs, and both are the recalibration rather than a preference:
 *
 *  - `minSpan` is {@link GOAL_HEADROOM_SCALE}, so the goal line is on the chart
 *    even when nobody has come near it — an axis fitted to a group who all
 *    logged a third of their day would otherwise put 1.0 off the top. That
 *    constant is a FLOOR on the axis, so 80% is where the line sits at its
 *    lowest axis and it descends from there as a group overshoots; the table on
 *    {@link GOAL_HEADROOM_SCALE} has the numbers.
 *  - `tieAbsoluteFloor` is {@link TIE_ABSOLUTE_FLOOR_FRACTION}, because the raw
 *    floor is two UNITS and would read here as twice anybody's whole day.
 *
 * There is deliberately no `target`: in fraction space the goal IS 1.0 for
 * everyone, and `minSpan` already puts the axis above it. Passing the
 * comparison's shared target through would be a raw number on a normalised
 * axis, which is the exact confusion the `axis` stamp exists to prevent.
 *
 * **The band it returns is computed and deliberately NOT DRAWN.** See
 * `ComparisonBand` in ./index.ts for the argument: shaded, it would say "how
 * far through their own day most people get", which is a follow-through
 * distribution and a characterisation of whoever sits below it. It is computed
 * because the trimming is what keeps one wild day from setting the axis — the
 * band's job here is `axisMax`, and the 1.0 goal line does its reference job.
 *
 * **`aboveAxis` needs no second statistic.** The median is scale-equivariant,
 * so `median(raw)/g` and `median(raw/g)` agree **up to floating-point
 * rounding** for one member's own goal `g`: their `typical` divided by their
 * own goal IS their typical in fraction space, and comparing that against
 * `axisMax` asks exactly the question value mode asks.
 *
 * Not an exact identity, and stated that way on purpose — division does not
 * distribute over the midpoint average an EVEN-length sample takes, so the two
 * can land one ULP apart (`[25, 7]` at `g = 0.3` gives 53.333333333333336 one
 * way and 53.33333333333334 the other). Immaterial at the scale of a chart, and
 * it costs nothing to be exact about which computation is authoritative: it is
 * `median(raw)/g` — the member's own `typical`, already on the wire, divided by
 * their own `goal`. Anything recomputing the median over normalised values is
 * answering the same question a second way and may disagree in the last bit, so
 * a verdict that lands within an ULP of `axisMax` could flip. Divide the
 * `typical`; do not re-median.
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
