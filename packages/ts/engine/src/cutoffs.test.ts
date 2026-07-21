import { describe, it, expect } from "vitest";
import type { DayBreak, OnboardingProfile } from "@pendi/types";
import { dayCutoffs } from "./cutoffs.js";
import { generateDayPlan } from "./index.js";

/**
 * The cutoffs are drawn from the user's OWN bedtime, which is the whole point:
 * "no coffee after 2pm" is simply wrong for someone who sleeps at 4am, and
 * advice that is wrong for you is advice you learn to ignore.
 */
const profile = (over: Partial<OnboardingProfile> = {}): OnboardingProfile => ({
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
  ...over,
});

const withBreaks = (breaks: DayBreak[]) => profile({ essentials: { breaks } });
const MEAL: DayBreak = {
  id: "d",
  label: "Dinner",
  kind: "meal",
  anchor: "evening",
};
const COFFEE: DayBreak = {
  id: "c",
  label: "Coffee",
  kind: "drink",
  anchor: "morning",
  at: "09:00",
  caffeineMg: 130,
};

describe("cutoffs derive from the user's own bedtime", () => {
  it("puts the lines 6 h and 3 h before a 23:00 bedtime", () => {
    const plan = generateDayPlan(withBreaks([COFFEE, MEAL]), "2026-07-21");
    const at = (kind: string) => plan.cutoffs.find((c) => c.kind === kind)?.at;
    expect(at("caffeine")).toBe("17:00");
    expect(at("heavy-meal")).toBe("20:00");
  });

  it("moves with a night owl instead of preaching a generic hour", () => {
    const owl = withBreaks([COFFEE, MEAL]);
    owl.wake = "11:00";
    owl.sleep = "03:00";
    const plan = generateDayPlan(owl, "2026-07-21");
    const at = (kind: string) => plan.cutoffs.find((c) => c.kind === kind)?.at;
    expect(at("caffeine")).toBe("21:00"); // 03:00 − 6 h
    expect(at("heavy-meal")).toBe("00:00"); // 03:00 − 3 h
  });

  it("carries the reason, so the line can be argued with", () => {
    const plan = generateDayPlan(withBreaks([COFFEE, MEAL]), "2026-07-21");
    const caffeine = plan.cutoffs.find((c) => c.kind === "caffeine")!;
    expect(caffeine.label).toBe("Last coffee");
    expect(caffeine.note).toContain("6 hours");
    const meal = plan.cutoffs.find((c) => c.kind === "heavy-meal")!;
    expect(meal.note).toContain("3 hours");
    // The marker has to agree with where the engine actually anchors the
    // evening meal, or Pendi is drawing a line it crosses itself.
    const dinner = plan.blocks.find((b) => b.uid === "break-d")!;
    expect(dinner.start.slice(11, 16)).toBe(meal.at);
  });

  it("only draws a line about something this person actually does", () => {
    // No caffeine anywhere → no caffeine marker. A cutoff for a habit you
    // don't have is noise, and noise is how a marker stops being read.
    const teetotal = generateDayPlan(withBreaks([MEAL]), "2026-07-21");
    expect(teetotal.cutoffs.map((c) => c.kind)).toEqual(["heavy-meal"]);

    const noMeals = generateDayPlan(withBreaks([COFFEE]), "2026-07-21");
    expect(noMeals.cutoffs.map((c) => c.kind)).toEqual(["caffeine"]);

    const nothing = generateDayPlan(withBreaks([]), "2026-07-21");
    expect(nothing.cutoffs).toEqual([]);
  });

  it("counts decaf as no caffeine, and a skipped break as not happening", () => {
    const decaf = generateDayPlan(
      withBreaks([{ ...COFFEE, caffeineMg: 0 }, MEAL]),
      "2026-07-21",
    );
    expect(decaf.cutoffs.some((c) => c.kind === "caffeine")).toBe(false);

    const skipped = generateDayPlan(
      withBreaks([{ ...COFFEE, skip: true }, MEAL]),
      "2026-07-21",
    );
    expect(skipped.cutoffs.some((c) => c.kind === "caffeine")).toBe(false);
  });

  it("says nothing when the waking day is too short for the line to mean anything", () => {
    // Wake 20:00, sleep 23:00: a 6-hour caffeine guard lands before they were
    // even up. That's a schedule the guidance doesn't fit, not a warning.
    const compressed = withBreaks([COFFEE, MEAL]);
    compressed.wake = "20:00";
    compressed.sleep = "23:00";
    expect(dayCutoffs(compressed, 23 * 60, []).map((c) => c.kind)).toEqual([]);
  });

  it("follows the day's real bedtime, so the marker and the note agree", () => {
    // dayCutoffs takes the EFFECTIVE sleep the caffeine note uses; a day that
    // genuinely runs late moves the line rather than pretending it didn't.
    const late = dayCutoffs(withBreaks([COFFEE, MEAL]), 25 * 60, []);
    expect(late.find((c) => c.kind === "caffeine")!.at).toBe("19:00");
  });
});
