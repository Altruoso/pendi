import { describe, it, expect } from "vitest";
import {
  retrievability,
  nextIntervalDays,
  reviewStability,
  freshnessFromSessions,
  ladderIntervalDays,
  examRidgelineDates,
  RETENTION_TUNING,
} from "./index.js";

describe("forgetting curve", () => {
  it("R=1 at t=0 and R=0.9 at t=stability, monotonically decreasing", () => {
    expect(retrievability(10, 0)).toBeCloseTo(1, 5);
    expect(retrievability(10, 10)).toBeCloseTo(0.9, 2);
    expect(retrievability(10, 20)).toBeLessThan(retrievability(10, 10));
    // A more stable memory decays slower.
    expect(retrievability(30, 10)).toBeGreaterThan(retrievability(10, 10));
  });

  it("nextIntervalDays at the 0.9 target ≈ stability", () => {
    expect(nextIntervalDays(10)).toBeCloseTo(10, 0);
    // Lowering the target retention spaces reviews further apart.
    expect(nextIntervalDays(10, 0.8)).toBeGreaterThan(
      nextIntervalDays(10, 0.9),
    );
  });
});

describe("stability update (the spacing effect)", () => {
  it("a more-due review (lower R) grows stability more", () => {
    const fresh = reviewStability(10, 0.9);
    const due = reviewStability(10, 0.7);
    expect(due).toBeGreaterThan(fresh);
    expect(fresh).toBeGreaterThan(10); // any successful review still grows it
  });

  it("a relapse (recall below the lapse line) resets stability", () => {
    expect(reviewStability(50, 0.4)).toBe(RETENTION_TUNING.lapseStabilityDays);
  });
});

describe("freshnessFromSessions", () => {
  it("no history → null", () => {
    expect(freshnessFromSessions([], "2026-06-10T09:00:00Z")).toBeNull();
  });

  it("a long-untouched skill reads rusty (due), a recently-practiced one fresh", () => {
    const rusty = freshnessFromSessions(
      ["2026-05-01T10:00:00Z"],
      "2026-06-10T10:00:00Z",
    )!;
    expect(rusty.due).toBe(true);
    expect(rusty.retrievability).toBeLessThan(0.9);

    // Practiced steadily and recently → fresh, not due, stability grown above the
    // initial 2 days, next review pushed out.
    const dates = [
      "2026-06-01T10:00:00Z",
      "2026-06-04T10:00:00Z",
      "2026-06-07T10:00:00Z",
      "2026-06-10T10:00:00Z",
    ];
    const fresh = freshnessFromSessions(dates, "2026-06-10T18:00:00Z")!;
    expect(fresh.due).toBe(false);
    expect(fresh.retrievability).toBeGreaterThan(0.9);
    expect(fresh.stabilityDays).toBeGreaterThan(
      RETENTION_TUNING.initialStabilityDays,
    );
    expect(fresh.lastReviewedAt).toBe("2026-06-10T10:00:00Z");
    expect(fresh.nextReviewDate > "2026-06-10").toBe(true);
  });
});

describe("ladder fallback", () => {
  it("the zero-config ladder is 1, 3, 7, 14, 30, then expands", () => {
    expect([0, 1, 2, 3, 4].map(ladderIntervalDays)).toEqual([1, 3, 7, 14, 30]);
    expect(ladderIntervalDays(5)).toBeGreaterThan(30);
    expect(ladderIntervalDays(6)).toBeGreaterThan(ladderIntervalDays(5));
  });
});

describe("exam ridgeline (Cepeda 2008)", () => {
  it("spaces reviews with expanding gaps, last one before the sitting, never on exam day", () => {
    const dates = examRidgelineDates("2026-06-01", "2026-07-01", {
      sessions: 5,
      leadDays: 1,
    });
    expect(dates.length).toBeGreaterThanOrEqual(4);
    expect(dates[0]).toBe("2026-06-01");
    expect(dates[dates.length - 1]).toBe("2026-06-30"); // a day before the exam
    expect(dates.includes("2026-07-01")).toBe(false); // no night-before cram
    // strictly increasing, and gaps expand (last gap ≥ first gap)
    const gaps = dates
      .slice(1)
      .map((d, i) => (Date.parse(d) - Date.parse(dates[i])) / 86_400_000);
    expect(gaps.every((g) => g > 0)).toBe(true);
    expect(gaps[gaps.length - 1]).toBeGreaterThanOrEqual(gaps[0]);
  });

  it("collapses to a single session when there's no runway to space", () => {
    expect(examRidgelineDates("2026-06-01", "2026-06-01")).toEqual([
      "2026-06-01",
    ]);
  });
});
