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
    expect(median([9, 1, 7, 3, 5])).toBe(5);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("answers 0 for an empty sample rather than NaN", () => {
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
    expect(medianAbsoluteDeviation([1, 3, 4, 6, 8])).toBe(2);
  });

  it("reports zero spread when most of the sample shares one value", () => {
    expect(medianAbsoluteDeviation([12, 12, 12, 12, 20])).toBe(0);
  });

  it("measures the mean distance from the MEDIAN, not from the mean", () => {
    // The fallback's 1.253314 is calibrated for deviations about the MEDIAN;
    // measuring them about the mean would mis-scale every fallback score.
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
    const scores = modifiedZScores([1, 2, 3, 4, 5, 100]);
    expect(scores[5]).toBeCloseTo((0.6745 * 96.5) / 1.5, 6);
    expect(scores[2]).toBeCloseTo((0.6745 * -0.5) / 1.5, 6);
  });

  it("falls back to the mean deviation when the MAD is zero", () => {
    const scores = modifiedZScores([12, 12, 12, 12, 20]);
    expect(scores[4]).toBeCloseTo(8 / (1.253314 * 1.6), 6);
    expect(scores.slice(0, 4)).toEqual([0, 0, 0, 0]);
  });

  it("is MAGNITUDE-BLIND on the fallback branch — pinned so nobody trusts it", () => {
    // Where a majority share the median, the published fallback score is
    // 1 / (1.253314 · deviating-fraction) — the same number whether the odd
    // value is one unit away or a thousand.
    expect(modifiedZScores([12, 12, 13])[2]).toBeCloseTo(
      modifiedZScores([12, 12, 200])[2],
      10,
    );
    const cloud = [...Array(80).fill(12), ...Array(40).fill(200)] as number[];
    expect(modifiedZScores(cloud)[119]).toBeCloseTo(
      modifiedZScores([12, 12, 200])[2],
      10,
    );
  });

  it("scores every value 0 when they are all identical", () => {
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
    // `MIN_OUTLIER_SAMPLE` counts the SAMPLE, not the people in a comparison:
    // two people's month is sixty-odd values, judged like any other sample that
    // size.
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
    // The fraction-only fallback flags nobody here however extreme they are;
    // the tie-majority branch measures the distance instead.
    expect(outlierFlags([12, 12, 12, 12, 20])[4]).toBe(true);
    expect(outlierFlags([12, 12, 200])[2]).toBe(true);
    expect(outlierFlags([12, 12, 12, 200])[3]).toBe(true);
  });

  it("marks the odd value in a large cloud, where the fraction rule never could", () => {
    // A quarter of the sample sits at 200, so no fraction-based score can ever
    // reach a fixed cut-off.
    const cloud = [...Array(90).fill(12), ...Array(30).fill(200)] as number[];
    const flags = outlierFlags(cloud);
    expect(flags.slice(0, 90).some(Boolean)).toBe(false);
    expect(flags.slice(90).every(Boolean)).toBe(true);
  });

  it("does NOT mark a trivial difference from the shared value", () => {
    expect(outlierFlags([12, 12, 13])).toEqual([false, false, false]);
    expect(outlierFlags([12, 12, 12, 12, 17])[4]).toBe(false); // 17 < 12 × 1.5
    expect(outlierFlags([12, 12, 12, 12, 19])[4]).toBe(true);
    // The absolute floor, for metrics whose ordinary day is one or two: half
    // again of 1 is half a unit, which would make every 2 an outlier.
    expect(outlierFlags([1, 1, 1, 2])[3]).toBe(false);
    expect(outlierFlags([1, 1, 1, 4])[3]).toBe(true);
  });

  it("keeps the modified-z path for samples that have real spread", () => {
    expect(outlierFlags([12, 11, 13, 200])).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it("does not treat an even split as one odd value", () => {
    expect(outlierFlags([12, 12, 20, 20])).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("sits on a seam where the two branches meet — pinned, not fixed", () => {
    // Inherent to Iglewicz–Hoaglin: a rule that changes estimator when the MAD
    // hits zero has a seam exactly there. One glass of jitter in the majority
    // moves the MAD off zero, and the tie branch is the more eager of the two.
    expect(medianAbsoluteDeviation([8, 8, 8, 8, 13])).toBe(0);
    expect(outlierFlags([8, 8, 8, 8, 13])[4]).toBe(true);

    expect(medianAbsoluteDeviation([8, 7, 9, 8, 13])).toBe(1);
    expect(modifiedZScores([8, 7, 9, 8, 13])[4]).toBeCloseTo(3.3725, 4);
    expect(outlierFlags([8, 7, 9, 8, 13])[4]).toBe(false);
  });

  it("honours a caller-supplied threshold on the modified-z path", () => {
    expect(MODIFIED_Z_THRESHOLD).toBe(3.5);
    expect(outlierFlags([12, 11, 13, 200], 200)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("cannot tell an un-logged day from a zero — which is why callers filter", () => {
    // Nothing here can distinguish "logged nothing" from "logged none", so
    // absence must be filtered out BEFORE the call; the comparison payload
    // keeps members with no logged days out of every sample.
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
    // `axisMax` is the 1.1 headroom over the ordinary high, never over the
    // outlier, which the renderer clamps with a marker instead.
    const band = robustBand([12, 12, 12, 12, 12, 20]);
    expect(band.center).toBe(12);
    expect(band.low).toBe(12);
    expect(band.high).toBe(12);
    expect(band.axisMax).toBeCloseTo(13.2, 10);
    expect(band.hasOutliers).toBe(true);
  });

  it("keeps the axis at the ordinary values in the smallest groups too", () => {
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
    const cloud = [...Array(90).fill(12), ...Array(30).fill(200)] as number[];
    const band = robustBand(cloud);
    expect(band.center).toBe(12);
    expect(band.high).toBe(12);
    expect(band.axisMax).toBeCloseTo(13.2, 10);
    expect(band.hasOutliers).toBe(true);
  });

  it("does not claim outliers for a value that is merely unusually low", () => {
    // `hasOutliers` asks whether anything is drawn ABOVE the axis, which a low
    // value never is.
    const band = robustBand([100, 100, 101, 99, 100, 1]);
    expect(band.low).toBe(99);
    expect(band.high).toBe(101);
    expect(band.hasOutliers).toBe(false);
  });

  it("never ends the axis below the shared goal line", () => {
    const band = robustBand([12, 12, 12, 12, 12, 20], { target: 16 });
    expect(band.axisMax).toBe(16);
  });

  it("never ends the axis below the largest ordinary value", () => {
    const band = robustBand([4, 5, 6, 5, 5], { target: 1 });
    expect(band.axisMax).toBeGreaterThanOrEqual(6);
  });

  it("degrades to plain min/max for a two-person comparison", () => {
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
    expect(robustBand([1, 1, 1, 2]).hasOutliers).toBe(false);
    expect(robustBand([1, 1, 1, 2], { tieAbsoluteFloor: 0 }).hasOutliers).toBe(
      true,
    );
  });

  it("is unchanged by the floor becoming a parameter", () => {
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
    // `[1, 1, 1.67]` is twenty-among-twelves normalised by each person's own
    // goal; the default floor means "two whole goals", so it flags nothing.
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
    // Half again of 0.3 is 0.15, which would make somebody's better week the
    // odd one out; a quarter of one's own day is the noise line.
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
    const band = fractionBand([1, 1, 1.67]);
    expect(band.axis).toBe("fraction");
    expect(band.center).toBe(1);
    expect(band.low).toBe(1);
    expect(band.high).toBe(1);
    expect(band.axisMax).toBe(GOAL_HEADROOM_SCALE);
    expect(band.hasOutliers).toBe(true);

    // A floor of two whole goals flags nobody, so the axis stretches to cover
    // the 1.67 and a finished day is drawn at 54% of a chart whose goal line
    // was meant to sit at 80%.
    const naive = robustBand([1, 1, 1.67], { minSpan: GOAL_HEADROOM_SCALE });
    expect(naive.hasOutliers).toBe(false);
    expect(naive.axisMax).toBeCloseTo(1.837, 3);
    expect(1 / naive.axisMax).toBeCloseTo(0.544, 3);
  });

  it("leaves routine overshoot on the axis instead of badging it", () => {
    const band = fractionBand([1.05, 1.1, 1.15, 1.08, 1.12]);
    expect(band.hasOutliers).toBe(false);
    expect(band.axisMax).toBeGreaterThanOrEqual(GOAL_HEADROOM_SCALE);
  });

  it("keeps the goal line at 80% when nobody is anywhere near it", () => {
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
    // The band is still COMPUTED in fraction mode even though it is not drawn:
    // the trimming is what holds `axisMax` at 1.25.
    const band = fractionBand([1, 1, 1, 1, 8]);
    expect(band.axisMax).toBe(GOAL_HEADROOM_SCALE);
    expect(band.hasOutliers).toBe(true);
  });

  it("carries the dimensionless margin over untouched", () => {
    expect(TIE_RELATIVE_MARGIN).toBe(0.5);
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
    // where the line sits at its LOWEST axis and it descends from there.
    const linePct = (xs: number[]) =>
      Math.round((1 / fractionBand(xs).axisMax) * 100);
    expect(linePct([0.3, 0.33, 0.31])).toBe(80);
    expect(linePct([1, 1, 1])).toBe(80);
    expect(linePct([2, 2, 2])).toBe(45);
    expect(linePct([3, 3, 3])).toBe(30);
    expect(linePct([10, 10, 10])).toBe(9);
    // Integer percent absorbs a change to the headroom — 0.11 and 0.12 both
    // print 45 on the 2x row — so this is the assertion that falsifies the
    // literal `1.1` in the doc's `max(1.1 · h, 1.25)`.
    expect(fractionBand([2, 2, 2]).axisMax).toBeCloseTo(2.2, 10);
    // Pinning the axis at 1.25 instead would put every one of those
    // overshooting members off-scale, every day.
    expect(fractionBand([2, 2, 2]).hasOutliers).toBe(false);
  });

  it("is scale-equivariant only up to floating-point rounding", () => {
    // Division does not distribute over the midpoint average an EVEN-length
    // sample takes, which is why `fractionBand`'s doc says these AGREE rather
    // than that they are identical.
    const raw = [25, 7];
    const g = 0.3;
    expect(median(raw) / g).not.toBe(median(raw.map((x) => x / g)));
    expect(median(raw) / g).toBeCloseTo(median(raw.map((x) => x / g)), 10);
    // An odd-length sample picks a single element, so there is nothing to
    // average and the two agree exactly.
    expect(median([25, 7, 9]) / g).toBe(median([25, 7, 9].map((x) => x / g)));
  });
});
