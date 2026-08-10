import { describe, expect, it } from "vitest";
import {
  GOAL_HEADROOM_SCALE,
  MIN_OUTLIER_SAMPLE,
  MODIFIED_Z_THRESHOLD,
  TIE_ABSOLUTE_FLOOR,
  TIE_ABSOLUTE_FLOOR_FRACTION,
  TIE_RELATIVE_MARGIN,
  fractionBand,
  meanAbsoluteDeviation,
  median,
  medianAbsoluteDeviation,
  modifiedZScores,
  outlierFlags,
  robustBand,
} from "./robust-stats.js";

describe("median", () => {
  it("takes the middle value of an odd sample", () => {
    expect(median([1, 2, 3])).toBe(2);
    expect(median([5])).toBe(5);
  });

  it("averages the middle two of an even sample", () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([10, 20])).toBe(15);
  });

  it("does not care what order the values arrive in", () => {
    // Values reach these functions in day order, or in whatever order the
    // members came back from the database. Sorting is this module's job.
    expect(median([9, 1, 7, 3, 5])).toBe(5);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("answers 0 for an empty sample rather than NaN", () => {
    // Every caller draws with this number. A NaN would propagate into an axis
    // and blank the chart; 0 is the only honest non-NaN answer.
    expect(median([])).toBe(0);
  });

  it("never sorts the caller's array in place", () => {
    const xs = [3, 1, 2];
    median(xs);
    expect(xs).toEqual([3, 1, 2]);
  });
});

describe("spread — MAD and mean absolute deviation", () => {
  it("measures the median distance from the median", () => {
    // median 4; distances 3,1,0,2,4 → sorted 0,1,2,3,4 → 2.
    expect(medianAbsoluteDeviation([1, 3, 4, 6, 8])).toBe(2);
  });

  it("reports zero spread when most of the sample shares one value", () => {
    // The case this whole module is built around: four identical logs and one
    // different one leave the MAD at exactly 0, so the primary score is
    // unusable and the fallback below has to carry it.
    expect(medianAbsoluteDeviation([12, 12, 12, 12, 20])).toBe(0);
  });

  it("measures the mean distance from the MEDIAN, not from the mean", () => {
    // The 1.253314 constant in the fallback is calibrated for deviations about
    // the median. Measuring them about the mean would quietly mis-scale every
    // fallback score.
    expect(meanAbsoluteDeviation([12, 12, 12, 12, 20])).toBeCloseTo(1.6, 10);
    expect(meanAbsoluteDeviation([2, 4, 6])).toBeCloseTo(4 / 3, 10);
  });

  it("answers 0 for an empty sample", () => {
    expect(medianAbsoluteDeviation([])).toBe(0);
    expect(meanAbsoluteDeviation([])).toBe(0);
  });

  it("never sorts the caller's array in place", () => {
    const xs = [8, 1, 4, 3, 6];
    medianAbsoluteDeviation(xs);
    meanAbsoluteDeviation(xs);
    expect(xs).toEqual([8, 1, 4, 3, 6]);
  });
});

describe("modifiedZScores", () => {
  it("scores against the MAD when the sample has real spread", () => {
    // median 3.5, MAD 1.5 → 0.6745 × 96.5 / 1.5 for the 100.
    const scores = modifiedZScores([1, 2, 3, 4, 5, 100]);
    expect(scores[5]).toBeCloseTo((0.6745 * 96.5) / 1.5, 6);
    expect(scores[2]).toBeCloseTo((0.6745 * -0.5) / 1.5, 6);
  });

  it("falls back to the mean deviation when the MAD is zero", () => {
    // Five people, four of them on twelve: MAD 0, meanAD 8/5 = 1.6, so the
    // twenty scores 8 / (1.253314 × 1.6). Without this branch the score would
    // be a division by zero and nobody would ever be marked.
    const scores = modifiedZScores([12, 12, 12, 12, 20]);
    expect(scores[4]).toBeCloseTo(8 / (1.253314 * 1.6), 6);
    expect(scores.slice(0, 4)).toEqual([0, 0, 0, 0]);
  });

  it("is MAGNITUDE-BLIND on the fallback branch — pinned so nobody trusts it", () => {
    // The trap this module's decision rule exists to route around: when a
    // majority share the median, the published fallback score is
    // 1 / (1.253314 · deviating-fraction) — the same number whether the odd
    // value is one unit away or a thousand. Both of these are 2.39.
    expect(modifiedZScores([12, 12, 13])[2]).toBeCloseTo(
      modifiedZScores([12, 12, 200])[2],
      10,
    );
    // …and more data never rescues it: a third of a 120-point cloud sitting at
    // 200 scores exactly what a third of a 3-point one does.
    const cloud = [...Array(80).fill(12), ...Array(40).fill(200)] as number[];
    expect(modifiedZScores(cloud)[119]).toBeCloseTo(
      modifiedZScores([12, 12, 200])[2],
      10,
    );
  });

  it("scores every value 0 when they are all identical", () => {
    // Both spreads are zero here. Nothing deviates from anything, so the answer
    // is 0 across the board — not NaN, and not Infinity.
    expect(modifiedZScores([7, 7, 7, 7])).toEqual([0, 0, 0, 0]);
  });

  it("returns an empty array for an empty sample", () => {
    expect(modifiedZScores([])).toEqual([]);
  });

  it("stays index-aligned with the input", () => {
    const xs = [20, 12, 12, 12, 12];
    const scores = modifiedZScores(xs);
    expect(scores).toHaveLength(xs.length);
    expect(scores[0]).toBeGreaterThan(0);
    expect(scores[1]).toBe(0);
  });
});

describe("outlierFlags", () => {
  it("marks the one big value among identical ones, and nobody else", () => {
    // The developer's own example, and the reason the MAD-zero fallback is the
    // PRIMARY path rather than an edge case: everyone logs twelve, one person
    // logs twenty.
    expect(outlierFlags([12, 12, 12, 12, 12, 20])).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it("marks an unusually LOW value too", () => {
    // Symmetric by construction — the score's absolute value is what is
    // compared. Someone far below typical is as much "not the middle" as
    // someone far above it.
    expect(outlierFlags([100, 100, 101, 99, 100, 1])).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it("marks nobody below three values", () => {
    // With two numbers each sits the same distance from their shared median, so
    // any verdict would amount to "the larger one is unusual" — which is not a
    // finding, it is an ordering. This is about the SAMPLE and says nothing
    // about how many people are in a comparison: two people's month is sixty-odd
    // values, and it is judged like any other sample that size.
    expect(outlierFlags([12, 20])).toEqual([false, false]);
    expect(outlierFlags([1, 1000])).toEqual([false, false]);
    expect(outlierFlags([5])).toEqual([false]);
    expect(outlierFlags([])).toEqual([]);
    expect(MIN_OUTLIER_SAMPLE).toBe(3);
  });

  it("marks nobody when everyone logs the same amount", () => {
    expect(outlierFlags([12, 12, 12, 12])).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("marks the odd value at every sample size, not just large ones", () => {
    // The developer's scenario at the smallest sizes it can occur at. The
    // published fallback score cannot do this — it depends only on the
    // deviating FRACTION, so it flags nobody here however extreme they are.
    // The tie-majority branch measures the distance instead.
    expect(outlierFlags([12, 12, 12, 12, 20])[4]).toBe(true);
    expect(outlierFlags([12, 12, 200])[2]).toBe(true);
    expect(outlierFlags([12, 12, 12, 200])[3]).toBe(true);
  });

  it("marks the odd value in a large cloud, where the fraction rule never could", () => {
    // Three members logging 12 every day and one logging 200 every day, over
    // thirty days. A quarter of the sample sits at 200, so no fraction-based
    // score can ever reach a fixed cut-off — and yet this is precisely the
    // chart the feature exists to keep legible.
    const cloud = [...Array(90).fill(12), ...Array(30).fill(200)] as number[];
    const flags = outlierFlags(cloud);
    expect(flags.slice(0, 90).some(Boolean)).toBe(false);
    expect(flags.slice(90).every(Boolean)).toBe(true);
  });

  it("does NOT mark a trivial difference from the shared value", () => {
    // The counterweight to the case above, and the reason the tie branch is a
    // RELATIVE margin rather than "anything that isn't the median". One glass
    // either way is not a finding about a person.
    expect(outlierFlags([12, 12, 13])).toEqual([false, false, false]);
    expect(outlierFlags([12, 12, 12, 12, 17])[4]).toBe(false); // 17 < 12 × 1.5
    expect(outlierFlags([12, 12, 12, 12, 19])[4]).toBe(true);
    // …and the absolute floor, for metrics whose ordinary day is one or two:
    // half again of 1 is half a unit, which would make every 2 an outlier.
    expect(outlierFlags([1, 1, 1, 2])[3]).toBe(false);
    expect(outlierFlags([1, 1, 1, 4])[3]).toBe(true);
  });

  it("keeps the modified-z path for samples that have real spread", () => {
    // MAD > 0 here (the values genuinely differ), so the published rule runs
    // and the 200 is flagged by it — no tie branch involved.
    expect(outlierFlags([12, 11, 13, 200])).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it("does not treat an even split as one odd value", () => {
    // Two and two is not a majority sitting on one number, so the MAD is
    // non-zero and the z path judges it: nobody is the odd one out of a group
    // that disagrees down the middle.
    expect(outlierFlags([12, 12, 20, 20])).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("sits on a seam where the two branches meet — pinned, not fixed", () => {
    // The module header documents this discontinuity, so it is pinned here to
    // keep the documentation true. One glass of jitter in the majority moves
    // the MAD off zero, which switches which branch judges the sample, and the
    // tie branch is the more eager of the two: the 13 is flagged on the left
    // and not on the right. Inherent to Iglewicz–Hoaglin (a rule that changes
    // estimator when the MAD hits zero has a seam exactly there), not something
    // this module introduced — and far from where the confident cases live.
    expect(medianAbsoluteDeviation([8, 8, 8, 8, 13])).toBe(0);
    expect(outlierFlags([8, 8, 8, 8, 13])[4]).toBe(true);

    expect(medianAbsoluteDeviation([8, 7, 9, 8, 13])).toBe(1);
    expect(modifiedZScores([8, 7, 9, 8, 13])[4]).toBeCloseTo(3.3725, 4);
    expect(outlierFlags([8, 7, 9, 8, 13])[4]).toBe(false);
  });

  it("honours a caller-supplied threshold on the modified-z path", () => {
    expect(MODIFIED_Z_THRESHOLD).toBe(3.5);
    // A sample with real spread, and a cut-off a cautious caller could raise.
    expect(outlierFlags([12, 11, 13, 200], 200)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("cannot tell an un-logged day from a zero — which is why callers filter", () => {
    // A 0 left in the sample is judged as a value, and among people logging
    // twelve it is far enough away to be flagged. Nothing in this module can
    // distinguish "logged nothing" from "logged none", so absence must be
    // filtered out BEFORE the call. Pinned as a trap, not as desired
    // behaviour: the comparison payload keeps members with no logged days out
    // of every sample, and their series carries `aboveAxis: false`.
    expect(outlierFlags([0, 12, 12, 12, 12])[0]).toBe(true);
    expect(outlierFlags([12, 12, 12, 12].filter((v) => v > 0))).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("never sorts the caller's array in place", () => {
    const xs = [20, 12, 12, 12, 12];
    outlierFlags(xs);
    expect(xs).toEqual([20, 12, 12, 12, 12]);
  });
});

describe("robustBand", () => {
  it("keeps the axis where the data lives instead of stretching to an outlier", () => {
    // The failure this feature exists to prevent: one twenty-glass day must not
    // rescale everyone else's twelve into the floor of the chart. The axis
    // stops just above the ordinary values and the twenty is flagged for the
    // renderer to clamp with a marker.
    const band = robustBand([12, 12, 12, 12, 12, 20]);
    expect(band.center).toBe(12);
    expect(band.low).toBe(12);
    expect(band.high).toBe(12);
    expect(band.axisMax).toBeCloseTo(13.2, 10);
    expect(band.hasOutliers).toBe(true);
  });

  it("keeps the axis at the ordinary values in the smallest groups too", () => {
    // Three people, one of whom logs 200. The axis must stay at twelve plus
    // headroom — an axis of 220 draws everybody else's day at 5% of the chart,
    // which is the exact failure this module was written to prevent.
    for (const xs of [
      [12, 12, 200],
      [12, 12, 12, 200],
    ]) {
      const band = robustBand(xs);
      expect(band.high).toBe(12);
      expect(band.axisMax).toBeCloseTo(13.2, 10);
      expect(band.hasOutliers).toBe(true);
    }
  });

  it("keeps the axis at the ordinary values across a month of data", () => {
    // Three members at 12/day and one at 200/day for thirty days: a quarter of
    // every point is extreme, and the axis still belongs to the other three.
    const cloud = [...Array(90).fill(12), ...Array(30).fill(200)] as number[];
    const band = robustBand(cloud);
    expect(band.center).toBe(12);
    expect(band.high).toBe(12);
    expect(band.axisMax).toBeCloseTo(13.2, 10);
    expect(band.hasOutliers).toBe(true);
  });

  it("does not claim outliers for a value that is merely unusually low", () => {
    // `hasOutliers` asks whether anything is drawn ABOVE the axis, which a low
    // value never is — it is already inside the chart and needs no clamping.
    const band = robustBand([100, 100, 101, 99, 100, 1]);
    expect(band.low).toBe(99);
    expect(band.high).toBe(101);
    expect(band.hasOutliers).toBe(false);
  });

  it("never ends the axis below the shared goal line", () => {
    // A target above everything logged so far still has to be drawable — a goal
    // line off the top of the chart is worse than no goal line.
    const band = robustBand([12, 12, 12, 12, 12, 20], { target: 16 });
    expect(band.axisMax).toBe(16);
  });

  it("never ends the axis below the largest ordinary value", () => {
    const band = robustBand([4, 5, 6, 5, 5], { target: 1 });
    expect(band.axisMax).toBeGreaterThanOrEqual(6);
  });

  it("degrades to plain min/max for a two-person comparison", () => {
    // Nothing is flagged below three values, so the band is simply the range —
    // and the axis covers both people, because neither of them is an outlier.
    const band = robustBand([12, 20]);
    expect(band.center).toBe(16);
    expect(band.low).toBe(12);
    expect(band.high).toBe(20);
    expect(band.axisMax).toBeCloseTo(22, 10);
    expect(band.hasOutliers).toBe(false);
  });

  it("gives an all-identical sample a centre and a drawable axis", () => {
    const band = robustBand([12, 12, 12, 12]);
    expect(band.center).toBe(12);
    expect(band.low).toBe(12);
    expect(band.high).toBe(12);
    expect(band.axisMax).toBeGreaterThan(12);
    expect(band.hasOutliers).toBe(false);
  });

  it("returns a safe, non-NaN band for an empty sample", () => {
    // A comparison nobody has logged into yet still renders.
    const band = robustBand([]);
    expect(band).toEqual({
      center: 0,
      low: 0,
      high: 0,
      axisMax: 1,
      hasOutliers: false,
      axis: "value",
    });
    expect(robustBand([], { target: 8 }).axisMax).toBe(8);
  });

  it("never reports a zero-height axis", () => {
    // Zeros should not reach here (an un-logged day is absence, not a measured
    // zero), but an axis of height zero cannot be drawn at all, so the floor
    // holds even for input the contract discourages.
    for (const xs of [[], [0], [0, 0, 0]]) {
      expect(robustBand(xs).axisMax).toBeGreaterThan(0);
    }
    expect(robustBand([0, 0], { minSpan: 0 }).axisMax).toBeGreaterThan(0);
    expect(robustBand([2, 2, 2], { minSpan: 10 }).axisMax).toBe(10);
  });

  it("never sorts the caller's array in place", () => {
    const xs = [20, 12, 12, 12, 12];
    robustBand(xs);
    expect(xs).toEqual([20, 12, 12, 12, 12]);
  });

  it("stamps its answer as being in the sample's own units", () => {
    expect(robustBand([12, 12, 12]).axis).toBe("value");
    expect(robustBand([]).axis).toBe("value");
    expect(robustBand([12, 12, 12], { target: 8 }).axis).toBe("value");
  });

  it("passes a caller's tie floor down into the flags", () => {
    // Not a knob value mode should ever reach for — pinned because this
    // pass-through is the only thing standing between `fractionBand` and a
    // band that was never recalibrated at all.
    expect(robustBand([1, 1, 1, 2]).hasOutliers).toBe(false);
    expect(robustBand([1, 1, 1, 2], { tieAbsoluteFloor: 0 }).hasOutliers).toBe(
      true,
    );
  });

  it("is unchanged by the floor becoming a parameter", () => {
    // Every existing call site passes no floor, so it gets the constant it
    // always got. The API's own call — `robustBand(cloud, { target })` — is
    // among them.
    for (const xs of [
      [12, 12, 12, 12, 12, 20],
      [12, 12, 200],
      [100, 100, 101, 99, 100, 1],
      [1, 1, 1, 2],
      [],
    ]) {
      expect(robustBand(xs)).toEqual(
        robustBand(xs, { tieAbsoluteFloor: TIE_ABSOLUTE_FLOOR }),
      );
    }
  });
});

describe("outlierFlags · the tie floor carries units, so it is a parameter", () => {
  it("defaults to the raw floor, so no existing caller moved", () => {
    expect(TIE_ABSOLUTE_FLOOR).toBe(2);
    for (const xs of [
      [1, 1, 1, 2],
      [1, 1, 1, 4],
      [12, 12, 13],
      [12, 12, 12, 12, 20],
      [12, 12, 200],
    ]) {
      expect(outlierFlags(xs)).toEqual(
        outlierFlags(xs, MODIFIED_Z_THRESHOLD, TIE_ABSOLUTE_FLOOR),
      );
    }
  });

  it("lets a caller whose sample is NOT in raw units say so", () => {
    // `[1, 1, 1.67]` is the developer's twenty-among-twelves, normalised by each
    // person's own goal. Against a floor meaning "two whole goals" nothing is
    // flagged at all — the recalibration this parameter exists for.
    expect(outlierFlags([1, 1, 1.67])).toEqual([false, false, false]);
    expect(
      outlierFlags(
        [1, 1, 1.67],
        MODIFIED_Z_THRESHOLD,
        TIE_ABSOLUTE_FLOOR_FRACTION,
      ),
    ).toEqual([false, false, true]);
  });

  it("still refuses the relative margin where the shared value is tiny", () => {
    // What the floor is FOR survives the change of units. A group all logging a
    // third of their day: half again of 0.3 is 0.15, which would make somebody's
    // better week the odd one out. A quarter of one's own day is the noise line.
    expect(TIE_ABSOLUTE_FLOOR_FRACTION).toBe(0.25);
    const flags = (xs: number[]) =>
      outlierFlags(xs, MODIFIED_Z_THRESHOLD, TIE_ABSOLUTE_FLOOR_FRACTION);
    expect(flags([0.3, 0.3, 0.5])[2]).toBe(false);
    expect(flags([0.3, 0.3, 0.6])[2]).toBe(true);
  });

  it("falls back to the default for a floor nobody means to ask for", () => {
    expect(
      outlierFlags([12, 12, 13], MODIFIED_Z_THRESHOLD, Number.NaN),
    ).toEqual(outlierFlags([12, 12, 13]));
    expect(outlierFlags([1, 1, 1, 4], MODIFIED_Z_THRESHOLD, -5)).toEqual(
      outlierFlags([1, 1, 1, 4]),
    );
    // Zero IS meaningful: it asks for the relative margin on its own.
    expect(outlierFlags([1, 1, 1, 2], MODIFIED_Z_THRESHOLD, 0)[3]).toBe(true);
  });
});

describe("fractionBand", () => {
  it("pins the recalibration against the naive port it would have been", () => {
    // The developer's twenty-among-twelves, normalised: two people finishing
    // their own day and one at 1.67 of theirs.
    const band = fractionBand([1, 1, 1.67]);
    expect(band.axis).toBe("fraction");
    expect(band.center).toBe(1);
    expect(band.low).toBe(1);
    expect(band.high).toBe(1);
    expect(band.axisMax).toBe(GOAL_HEADROOM_SCALE);
    expect(band.hasOutliers).toBe(true);

    // And the same call WITHOUT the recalibrated floor, which is what a port
    // that carried `TIE_ABSOLUTE_FLOOR` across would have shipped: a floor of
    // two whole goals flags nobody, so the axis stretches to cover the 1.67 and
    // a finished day is drawn at 54% of a chart whose goal line was meant to sit
    // at 80%.
    const naive = robustBand([1, 1, 1.67], { minSpan: GOAL_HEADROOM_SCALE });
    expect(naive.hasOutliers).toBe(false);
    expect(naive.axisMax).toBeCloseTo(1.837, 3);
    expect(1 / naive.axisMax).toBeCloseTo(0.544, 3);
  });

  it("leaves routine overshoot on the axis instead of badging it", () => {
    // Somebody who reliably lands at 105–115% of their own goal. A clamp at
    // exactly 1.0 costs them their whole line and hands them a marker most days;
    // the over-band draws them to scale.
    const band = fractionBand([1.05, 1.1, 1.15, 1.08, 1.12]);
    expect(band.hasOutliers).toBe(false);
    expect(band.axisMax).toBeGreaterThanOrEqual(GOAL_HEADROOM_SCALE);
  });

  it("keeps the goal line at 80% when nobody is anywhere near it", () => {
    // Fitted to this sample alone the axis would stop at 0.39 and 1.0 would be
    // off the top of the chart — a goal line nobody can see is worse than none.
    const band = fractionBand([0.3, 0.33, 0.35, 0.31]);
    expect(band.axisMax).toBe(GOAL_HEADROOM_SCALE);
    expect(1 / band.axisMax).toBeCloseTo(0.8, 10);
  });

  it("never puts the goal line off the top, whatever the sample", () => {
    expect(GOAL_HEADROOM_SCALE).toBe(1.25);
    for (const xs of [[], [0.1], [0.5, 0.5, 0.5], [1, 1, 1.67], [3, 3, 3]]) {
      const band = fractionBand(xs);
      expect(band.axisMax).toBeGreaterThanOrEqual(GOAL_HEADROOM_SCALE);
      expect(band.axis).toBe("fraction");
    }
  });

  it("flags one wild day without letting it set the axis", () => {
    // Four people finishing their days and one who logged eight times their own
    // goal. This is why the band is still COMPUTED in fraction mode even though
    // it is not drawn: the trimming is what keeps `axisMax` at 1.25.
    const band = fractionBand([1, 1, 1, 1, 8]);
    expect(band.axisMax).toBe(GOAL_HEADROOM_SCALE);
    expect(band.hasOutliers).toBe(true);
  });

  it("carries the dimensionless margin over untouched", () => {
    expect(TIE_RELATIVE_MARGIN).toBe(0.5);
    // Half again of a finished day is the same boundary in both spaces.
    expect(fractionBand([1, 1, 1.5]).hasOutliers).toBe(false);
    expect(fractionBand([1, 1, 1.6]).hasOutliers).toBe(true);
  });

  it("never sorts the caller's array in place", () => {
    const xs = [1.67, 1, 1];
    fractionBand(xs);
    expect(xs).toEqual([1.67, 1, 1]);
  });

  it("lets the goal line DESCEND as a group overshoots — the documented table", () => {
    // `GOAL_HEADROOM_SCALE` is a floor on the axis, not a fixed axis, so 80% is
    // where the line sits at its LOWEST axis and it drops from there. Pinned
    // because three surfaces read the 80% figure, and because a change to the
    // headroom rule would silently falsify the table in that constant's doc.
    const linePct = (xs: number[]) =>
      Math.round((1 / fractionBand(xs).axisMax) * 100);
    expect(linePct([0.3, 0.33, 0.31])).toBe(80); // nowhere near their goals
    expect(linePct([1, 1, 1])).toBe(80); // landing on them
    expect(linePct([2, 2, 2])).toBe(45); // twice over, routinely
    expect(linePct([3, 3, 3])).toBe(30);
    expect(linePct([10, 10, 10])).toBe(9);
    // The FORMULA itself, not just its rounded projections. Integer percent
    // absorbs a small change to the headroom: at 0.11 the 2x row is 45.045% and
    // at 0.12 it is 44.64%, both of which still print as 45, so the rows above
    // would keep passing while the literal `1.1` in the doc's
    // `max(1.1 · h, 1.25)` went stale. This is the assertion that falsifies it.
    expect(fractionBand([2, 2, 2]).axisMax).toBeCloseTo(2.2, 10);
    // …and the alternative it was chosen over: pinning the axis at 1.25 would
    // put every one of those overshooting members off-scale, every day.
    expect(fractionBand([2, 2, 2]).hasOutliers).toBe(false);
  });

  it("is scale-equivariant only up to floating-point rounding", () => {
    // The doc on `fractionBand` says these AGREE rather than that they are
    // identical, and this is the counter-example behind that wording: division
    // does not distribute over the midpoint average an EVEN-length sample
    // takes. Pinned so nobody "simplifies" the claim back into an identity.
    const raw = [25, 7];
    const g = 0.3;
    expect(median(raw) / g).not.toBe(median(raw.map((x) => x / g)));
    expect(median(raw) / g).toBeCloseTo(median(raw.map((x) => x / g)), 10);
    // Odd-length samples pick a single element, so there is nothing to average
    // and the two agree exactly.
    expect(median([25, 7, 9]) / g).toBe(median([25, 7, 9].map((x) => x / g)));
  });
});
