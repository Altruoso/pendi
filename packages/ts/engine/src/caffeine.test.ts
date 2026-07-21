import { describe, it, expect } from "vitest";
import type { OnboardingProfile, PlanBlock } from "@pendi/types";
import { applyCaffeine, caffeineLift, SAMPLE_STEP } from "./energy-model.js";
import { CAFFEINE_TUNING } from "./catalog.js";
import { generateDayPlan } from "./index.js";

/**
 * Caffeine is the one input whose effect outlives the block that delivered it,
 * which is exactly why it gets its own kernel instead of riding the 75-minute
 * activity one. These pin the shape of that curve — not the exact numbers,
 * which are tunables, but the pharmacology the numbers are supposed to encode.
 */

const at = (minutes: number): PlanBlock =>
  ({
    id: `b-${minutes}`,
    uid: `b-${minutes}`,
    recurring: true,
    title: "Coffee",
    start: `2026-07-21T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`,
    end: "2026-07-21T09:15:00",
    kind: "break",
    energy: "medium",
    activityType: "break",
    energyRequirement: 0.2,
    expectedEnergyDelta: 0,
    value: 0.3,
    recommendation: "",
    caffeineMg: 130,
  }) as PlanBlock;

describe("caffeine kernel", () => {
  it("has to be absorbed before it does anything", () => {
    // The lift is near zero at the first sip and climbs — a single decaying
    // exponential (every other activity kernel) would peak instantly, which is
    // not how drinking a coffee works.
    expect(caffeineLift(130, 0)).toBe(0);
    expect(caffeineLift(130, 5)).toBeLessThan(caffeineLift(130, 30));
    expect(caffeineLift(130, 30)).toBeLessThan(caffeineLift(130, 60));
  });

  it("peaks at the measured Tmax, then outlasts every other block effect", () => {
    // Pinned to the vendored measurement the repo keeps, not to a number I
    // liked: Lin et al. 2022 (docs/research/lin-2022-recover-caffeine.pdf)
    // puts Tmax at ~1.75 h and t½ at ~4.3 h. If someone retunes the rate
    // constants, this fails rather than quietly drifting off the evidence.
    const samples = Array.from({ length: 97 }, (_, i) =>
      caffeineLift(130, i * 5),
    );
    const peakAt = samples.indexOf(Math.max(...samples)) * 5;
    expect(peakAt).toBeGreaterThanOrEqual(95);
    expect(peakAt).toBeLessThanOrEqual(115);
    // Still meaningfully present at the half-life, unlike the 75-minute
    // activity kernel which is all but gone by then.
    const peak = Math.max(...samples);
    expect(caffeineLift(130, 258)).toBeGreaterThan(peak * 0.35);
  });

  it("saturates: the second cup does much less than the first", () => {
    const one = caffeineLift(120, 60);
    const two = caffeineLift(240, 60);
    expect(two).toBeGreaterThan(one);
    expect(two).toBeLessThan(one * 2); // diminishing, never linear
    expect(caffeineLift(600, 60)).toBeLessThanOrEqual(CAFFEINE_TUNING.maxLift);
  });

  it("lifts the curve only after the cup, never before it", () => {
    const flat = new Array(48).fill(0.5);
    const lifted = applyCaffeine(flat, [at(9 * 60)]);
    const idx = (min: number) => Math.floor(min / SAMPLE_STEP);
    expect(lifted[idx(8 * 60)]).toBe(0.5); // an hour earlier: untouched
    expect(lifted[idx(10 * 60)]).toBeGreaterThan(0.5);
    expect(Math.max(...lifted)).toBeLessThanOrEqual(1);
  });

  it("does nothing at all without a dose", () => {
    const flat = new Array(48).fill(0.5);
    expect(
      applyCaffeine(flat, [{ ...at(9 * 60), caffeineMg: undefined }]),
    ).toEqual(flat);
  });
});

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  dob: "1996-01-01",
  sex: "prefer_not_to_say",
  wake: "07:00",
  sleep: "23:00",
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

const withBreak = (at: string, caffeineMg: number): OnboardingProfile => ({
  ...profile,
  essentials: {
    breaks: [
      {
        id: "coffee",
        label: "Coffee",
        kind: "drink",
        anchor: "midday",
        at,
        caffeineMg,
      },
    ],
  },
});

describe("caffeine in the day plan", () => {
  it("says when a coffee lands too close to bed, once, without nagging", () => {
    // Drake et al. 2013: caffeine 6 h before bed still measurably cost sleep.
    const late = generateDayPlan(withBreak("21:00", 130), "2026-07-21");
    const note = late.conflictNotes.find((n) => n.includes("caffeine"));
    expect(note).toBeDefined();
    expect(note).toContain("Coffee");
    // Information, not instruction: nothing is moved or removed for it.
    expect(late.blocks.some((b) => b.uid === "break-coffee")).toBe(true);
    expect(
      late.conflictNotes.filter((n) => n.includes("caffeine")),
    ).toHaveLength(1);
  });

  it("stays quiet about a morning coffee", () => {
    const early = generateDayPlan(withBreak("08:00", 130), "2026-07-21");
    expect(early.conflictNotes.some((n) => n.includes("caffeine"))).toBe(false);
  });

  it("leaves the curve alone when the drink has no caffeine in it", () => {
    const decaf = generateDayPlan(withBreak("14:00", 0), "2026-07-21");
    const none = generateDayPlan(
      {
        ...profile,
        essentials: {
          breaks: [
            {
              id: "coffee",
              label: "Coffee",
              kind: "drink",
              anchor: "midday",
              at: "14:00",
            },
          ],
        },
      },
      "2026-07-21",
    );
    expect(decaf.energyCurve).toEqual(none.energyCurve);
  });
});
