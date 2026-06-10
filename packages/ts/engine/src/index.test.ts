import { describe, it, expect } from "vitest";
import {
  GeneratedDayPlan,
  type OnboardingProfile,
  type PlanBlock,
} from "@pendi/types";
import {
  baselineEnergy,
  applyActivityEffects,
  generateDayPlan,
  chooseInterests,
  eventBudget,
  idealEventCount,
} from "./index.js";

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: ["gym", "kitchen", "park"],
  interests: [],
  location: { label: "Berlin" },
};

const DATE = "2026-06-09";
// 30-min sample indices
const idx = (h: number, m = 0) => (h * 60 + m) / 30;

function block(start: string, over: Partial<PlanBlock>): PlanBlock {
  return {
    id: "t",
    title: "t",
    start,
    end: start,
    kind: "personal",
    energy: "medium",
    recommendation: "",
    activityType: "other",
    energyRequirement: 0.5,
    expectedEnergyDelta: 0,
    value: 0.5,
    ...over,
  };
}

describe("baseline energy curve (two-process model)", () => {
  const c = baselineEnergy(profile, DATE);

  it("has the documented shape: morning rise, post-lunch dip, evening rebound", () => {
    const lateMorning = c[idx(11)];
    const dip = c[idx(14)];
    const evening = c[idx(18)];
    const wake = c[idx(7)];
    const morningPeak = Math.max(c[idx(9)], c[idx(10)], c[idx(11)]);
    expect(morningPeak).toBeGreaterThan(wake); // morning rise
    expect(dip).toBeLessThan(lateMorning); // post-lunch dip
    expect(dip).toBeLessThan(evening); // evening rebound above the dip
  });

  it("is low during sleep and within [0,1]", () => {
    expect(c[idx(3)]).toBeLessThan(0.15); // 03:00 asleep
    expect(Math.min(...c)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...c)).toBeLessThanOrEqual(1);
  });
});

describe("activity-effects layer", () => {
  const base = baselineEnergy(profile, DATE);

  it("a midday light-movement block lifts the post-lunch trough", () => {
    const move = block(`${DATE}T13:30:00Z`, {
      activityType: "movement",
      expectedEnergyDelta: 0.12,
    });
    const after = applyActivityEffects(base, [move]);
    expect(after[idx(14)]).toBeGreaterThan(base[idx(14)]);
  });

  it("a demanding focus block leaves a fatigue dip after it", () => {
    const focus = block(`${DATE}T09:00:00Z`, {
      activityType: "focus",
      expectedEnergyDelta: -0.1,
    });
    const after = applyActivityEffects(base, [focus]);
    expect(after[idx(10)]).toBeLessThan(base[idx(10)]);
  });

  it("success vs failure shifts the rest of the day in opposite directions", () => {
    const win = block(`${DATE}T09:00:00Z`, {
      energyRequirement: 0.8,
      value: 0.8,
      outcome: "success",
    });
    const lose = block(`${DATE}T09:00:00Z`, {
      energyRequirement: 0.8,
      value: 0.8,
      outcome: "fail",
    });
    const a = applyActivityEffects(base, [win]);
    const b = applyActivityEffects(base, [lose]);
    expect(a[idx(10)]).toBeGreaterThan(b[idx(10)]);
  });
});

describe("interest cadence", () => {
  const interests = [
    { label: "guitar", cadencePerWeek: 3 },
    { label: "gaming", cadencePerWeek: 2 },
    { label: "art", cadencePerWeek: 1 },
  ];

  it("rotates featured interests across consecutive days (anti-adaptation)", () => {
    const day1 = chooseInterests(interests, "2026-06-09", [], 2);
    const history = day1.map((i) => ({
      date: "2026-06-09",
      interest: i.label,
    }));
    const day2 = chooseInterests(interests, "2026-06-10", history, 2);
    expect(day1[0].label).not.toBe(day2[0].label);
    expect(day2.map((i) => i.label)).toContain("art");
  });

  it("rotates two equal-cadence interests through the prominent slot", () => {
    const both = [
      { label: "art", cadencePerWeek: 3 },
      { label: "music", cadencePerWeek: 3 },
    ];
    const history: { date: string; interest: string }[] = [];
    const prominent = new Set<string>();
    const shown = new Set<string>();
    for (let d = 0; d < 14; d++) {
      const date = `2026-06-${String(10 + d).padStart(2, "0")}`;
      const chosen = chooseInterests(both, date, history, 2);
      if (chosen[0]) prominent.add(chosen[0].label);
      chosen.forEach((c) => shown.add(c.label));
      for (const c of chosen) history.push({ date, interest: c.label });
    }
    // Both appear, and both take the lead (evening) slot at least once.
    expect(shown).toEqual(new Set(["art", "music"]));
    expect(prominent).toEqual(new Set(["art", "music"]));
  });

  it("features a daily interest every day (cadence is honored)", () => {
    const withPiano = [{ label: "piano", cadencePerWeek: 7 }, ...interests];
    const history: { date: string; interest: string }[] = [];
    let pianoDays = 0;
    for (let d = 0; d < 14; d++) {
      const date = `2026-06-${String(10 + d).padStart(2, "0")}`;
      const chosen = chooseInterests(withPiano, date, history, 2);
      if (chosen.some((i) => i.label === "piano")) pianoDays++;
      for (const c of chosen) history.push({ date, interest: c.label });
    }
    expect(pianoDays).toBe(14);
  });
});

describe("generateDayPlan", () => {
  it("returns a schema-valid GeneratedDayPlan", () => {
    const plan = generateDayPlan(
      { ...profile, interests: [{ label: "guitar", cadencePerWeek: 3 }] },
      DATE,
    );
    expect(() => GeneratedDayPlan.parse(plan)).not.toThrow();
    expect(plan.energyCurve.length).toBe(48);
    expect(plan.blocks.length).toBeGreaterThanOrEqual(5);
    expect(plan.blocks.some((b) => b.interest === "guitar")).toBe(true);
    expect(plan.targetEvents).toBe(7); // 16 h waking window
  });
});

describe("event budget (day structure)", () => {
  it("scales the target with the waking window, clamped to [5, 9]", () => {
    // 16 h day → ~7
    expect(idealEventCount({ ...profile, wake: "07:00", sleep: "23:00" })).toBe(
      7,
    );
    // Short 11 h day → floored at 5
    expect(idealEventCount({ ...profile, wake: "09:00", sleep: "20:00" })).toBe(
      5,
    );
    // Very long 22 h day → capped at 9
    expect(idealEventCount({ ...profile, wake: "02:00", sleep: "00:00" })).toBe(
      9,
    );
  });

  it("nudges older adults down a notch", () => {
    const young = idealEventCount({ ...profile, age: 30 });
    const old = idealEventCount({ ...profile, age: 70 });
    expect(old).toBe(young - 1);
  });

  it("caps demanding focus blocks at 3 and sets sane rails", () => {
    const b = eventBudget({ ...profile, wake: "07:00", sleep: "23:00" });
    expect(b.maxFocus).toBeLessThanOrEqual(3);
    expect(b.maxFocus).toBeGreaterThanOrEqual(1);
    expect(b.min).toBe(5);
    expect(b.max).toBe(9);
    expect(b.minBlockMin).toBe(30);
  });
});
