import { describe, expect, it } from "vitest";
import type { Commitment, OnboardingProfile } from "@pendi/types";
import {
  PROJECT_TUNING,
  buildBaseSchedule,
  capacityFromSkeleton,
  commitmentOfBlock,
  commitmentSpansOn,
  typicalProjectBudgetMin,
  weeklyCapacity,
  weeklyFreeMin,
} from "./index.js";

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

const withCommitments = (...cs: Commitment[]): OnboardingProfile => ({
  ...profile,
  commitments: cs,
});

const work = (over: Partial<Commitment> = {}): Commitment => ({
  id: "c-work",
  type: "work",
  label: "Work",
  days: ["MO", "TU", "WE", "TH", "FR"],
  start: "09:00",
  end: "17:00",
  commuteMin: 0,
  ...over,
});

describe("weeklyCapacity — the forecast, from the skeleton", () => {
  it("is deterministic: same profile, byte-identical answer", () => {
    const prof = withCommitments(work());
    expect(weeklyCapacity(prof)).toEqual(weeklyCapacity(prof));
  });

  it("covers all seven weekdays and never reports negative free time", () => {
    const cap = weeklyCapacity(withCommitments(work({ commuteMin: 45 })));
    for (const d of ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const) {
      expect(cap[d].weekday).toBe(d);
      expect(cap[d].freeMin).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(cap[d].freeMin)).toBe(true);
    }
  });

  it("a committed weekday holds far less than a free weekend day", () => {
    const cap = weeklyCapacity(withCommitments(work()));
    expect(cap.MO.freeMin).toBeLessThan(cap.SA.freeMin);
    // An eight-hour job, minus the lunch it splits around, is most of the
    // band: the weekday cannot be within an hour of the weekend.
    expect(cap.SA.freeMin - cap.MO.freeMin).toBeGreaterThan(300);
  });

  it("charges commute, which the skeleton emits no block for", () => {
    const none = weeklyCapacity(withCommitments(work({ commuteMin: 0 })));
    const far = weeklyCapacity(withCommitments(work({ commuteMin: 30 })));
    expect(far.MO.freeMin).toBeLessThan(none.MO.freeMin);
    // Only the day the commitment runs; Saturday is untouched.
    expect(far.SA.freeMin).toBe(none.SA.freeMin);
  });

  it("insideCommitment: headspaceMin is the answer when declared", () => {
    const cap = weeklyCapacity(withCommitments(work({ headspaceMin: 90 })));
    expect(cap.MO.insideCommitment["c-work"]).toBe(90);
    // Not a day it runs — no entry at all.
    expect(cap.SA.insideCommitment["c-work"]).toBeUndefined();
  });

  it("insideCommitment: zero is legal and reported verbatim", () => {
    const cap = weeklyCapacity(withCommitments(work({ headspaceMin: 0 })));
    expect(cap.MO.insideCommitment["c-work"]).toBe(0);
  });

  it("insideCommitment: unset falls back to the span minus what sits in it", () => {
    const cap = weeklyCapacity(withCommitments(work()));
    const open = cap.MO.insideCommitment["c-work"];
    // 09:00–17:00 is 480 minutes; the midday break splits it, so the
    // penetrable part is strictly less but still most of the span.
    expect(open).toBeLessThan(480);
    expect(open).toBeGreaterThan(360);
  });

  it("headspaceMin can only narrow, never widen, the span", () => {
    const cap = weeklyCapacity(
      withCommitments(
        work({ start: "09:00", end: "10:00", headspaceMin: 600 }),
      ),
    );
    expect(cap.MO.insideCommitment["c-work"]).toBe(60);
  });

  it("forecasts from a caller's own skeleton, not only from the profile", () => {
    const prof = withCommitments(work());
    expect(capacityFromSkeleton(buildBaseSchedule(prof), prof)).toEqual(
      weeklyCapacity(prof),
    );
  });

  it("weeklyFreeMin totals the week", () => {
    const cap = weeklyCapacity(profile);
    expect(weeklyFreeMin(cap)).toBe(
      (["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const).reduce(
        (n, d) => n + cap[d].freeMin,
        0,
      ),
    );
  });
});

describe("typicalProjectBudgetMin — one honest scalar", () => {
  const bounds = {
    floorMin: PROJECT_TUNING.sessionMinMin,
    ceilingMin: PROJECT_TUNING.defaultDailyBudgetMin,
  };

  it("never exceeds the tuning default, however open the week", () => {
    // A person with no commitments at all still gets today's default, not an
    // auto-generated, more aggressive plan (WELLBEING_EVIDENCE §0.0).
    expect(typicalProjectBudgetMin(weeklyCapacity(profile), bounds)).toBe(
      PROJECT_TUNING.defaultDailyBudgetMin,
    );
  });

  it("never returns zero, however booked the week", () => {
    // A shift covering the whole waking day on every single weekday: the
    // median day holds nothing. Zero is the documented hazard (a spinning
    // fill and a NaN sort), so the floor is one real session.
    const solid = weeklyCapacity(
      withCommitments(
        work({
          days: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          start: "07:00",
          end: "23:00",
        }),
      ),
    );
    const budget = typicalProjectBudgetMin(solid, bounds);
    expect(budget).toBe(PROJECT_TUNING.sessionMinMin);
    expect(budget).toBeGreaterThan(0);
  });

  it("takes the MEDIAN, so one wide weekend does not speak for the week", () => {
    // Five booked weekdays and two open weekend days: the median day is a
    // booked one, and the answer must reflect the week people actually live.
    const cap = weeklyCapacity(
      withCommitments(work({ start: "07:30", end: "22:00" })),
    );
    expect(cap.SA.freeMin).toBeGreaterThan(
      PROJECT_TUNING.defaultDailyBudgetMin,
    );
    expect(typicalProjectBudgetMin(cap, bounds)).toBeLessThan(
      PROJECT_TUNING.defaultDailyBudgetMin,
    );
  });
});

describe("commitmentOfBlock — identity, not resemblance", () => {
  const at = (id: string, start: string, end: string): Commitment =>
    work({ id, start, end });
  const id = (m: number) => m; // wake 07:00, so nothing folds
  const spans = (...cs: Commitment[]) => commitmentSpansOn(cs, "MO", id);

  const cA = at("c-a", "09:00", "17:00");
  const cB = at("c-b", "09:00", "11:00");

  it("an exact span match is that commitment, even nested in a label twin", () => {
    const s = spans(cA, cB);
    expect(commitmentOfBlock(s, 540, 1020, "Work")?.id).toBe("c-a");
    // The bug this exists for: cB is contained in cA and wears its label.
    expect(commitmentOfBlock(s, 540, 660, "Work")?.id).toBe("c-b");
  });

  it("a lunch-split segment resolves by the boundary it kept", () => {
    const s = spans(cA, cB);
    expect(commitmentOfBlock(s, 540, 750, "Work")?.id).toBe("c-a"); // shares start
    expect(commitmentOfBlock(s, 795, 1020, "Work")?.id).toBe("c-a"); // shares end
  });

  it("a block floating inside with no shared edge belongs to nobody", () => {
    // A 10:00 standup inside the workday is occupied time, not a segment of it
    // — even if someone named it "Work".
    expect(commitmentOfBlock(spans(cA), 600, 660, "Work")).toBeUndefined();
  });

  it("a different label is a definite no", () => {
    expect(commitmentOfBlock(spans(cA), 540, 1020, "Lunch")).toBeUndefined();
    expect(commitmentOfBlock(spans(cA), 540, 1020, undefined)).toBeUndefined();
  });

  it("is case- and whitespace-insensitive, as schedule.ts capitalizes", () => {
    expect(commitmentOfBlock(spans(cA), 540, 1020, "  work ")?.id).toBe("c-a");
  });

  it("ignores commitments that do not run that weekday", () => {
    const sat = spans(work({ id: "c-sat", days: ["SA"] }));
    expect(sat).toHaveLength(0);
    expect(commitmentOfBlock(sat, 540, 1020, "Work")).toBeUndefined();
  });

  it("is deterministic regardless of the commitments' array order", () => {
    const a = commitmentOfBlock(spans(cA, cB), 540, 660, "Work")?.id;
    const b = commitmentOfBlock(spans(cB, cA), 540, 660, "Work")?.id;
    expect(a).toBe(b);
  });
});
