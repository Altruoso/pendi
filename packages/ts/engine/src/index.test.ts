import { describe, it, expect } from "vitest";
import {
  GeneratedDayPlan,
  type OnboardingProfile,
  type PlanBlock,
  type ScheduleVersion,
  type DayOverride,
} from "@pendi/types";
import {
  baselineEnergy,
  applyActivityEffects,
  generateDayPlan,
  eventBudget,
  idealEventCount,
  occursOn,
  weekdayOf,
  spreadDays,
  buildBaseSchedule,
  resolveSchedule,
  expandSchedule,
} from "./index.js";

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: ["gym", "kitchen", "park"],
  work: { days: ["MO", "TU", "WE", "TH", "FR"], start: "09:00", end: "17:00" },
  goals: [],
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

describe("recurrence helpers", () => {
  it("occursOn: DAILY every day; WEEKLY honours BYDAY", () => {
    expect(occursOn("FREQ=DAILY", DATE)).toBe(true);
    expect(occursOn(`FREQ=WEEKLY;BYDAY=${weekdayOf(DATE)}`, DATE)).toBe(true);
    const otherDay = weekdayOf(DATE) === "MO" ? "TU" : "MO";
    expect(occursOn(`FREQ=WEEKLY;BYDAY=${otherDay}`, DATE)).toBe(false);
  });

  it("spreadDays spreads a cadence across the week without weekend bias", () => {
    expect(spreadDays(7)).toHaveLength(7);
    expect(spreadDays(3)).toHaveLength(3);
    expect(spreadDays(1)).toHaveLength(1);
  });
});

describe("schedule resolution (versioned, prioritized)", () => {
  const base: ScheduleVersion = {
    id: "base",
    priority: 0,
    validFrom: "2026-01-01",
    validUntil: null,
    blocks: [],
    source: "profile",
    createdAt: "2026-01-01T00:00:00Z",
  };
  const temp: ScheduleVersion = {
    id: "temp",
    priority: 10,
    validFrom: "2026-06-08",
    validUntil: "2026-06-12",
    blocks: [],
    source: "user",
    createdAt: "2026-06-07T00:00:00Z",
  };

  it("picks the highest-priority version whose range covers the date", () => {
    expect(resolveSchedule([base, temp], "2026-06-09")?.id).toBe("temp");
    expect(resolveSchedule([base, temp], "2026-06-20")?.id).toBe("base");
  });
});

describe("base schedule + expansion (uncapped goals, profile work days)", () => {
  const goals = [
    {
      label: "game",
      activityType: "leisure" as const,
      cadencePerWeek: 7,
      durationMin: 45,
    },
    {
      label: "piano",
      activityType: "focus" as const,
      cadencePerWeek: 7,
      durationMin: 30,
    },
    {
      label: "socialize",
      activityType: "leisure" as const,
      cadencePerWeek: 7,
      durationMin: 60,
    },
    {
      label: "art",
      activityType: "leisure" as const,
      cadencePerWeek: 7,
      durationMin: 45,
    },
  ];

  it("schedules every daily goal — no 7-event cap", () => {
    const schedule = buildBaseSchedule({ ...profile, goals });
    const plan = expandSchedule(schedule, { ...profile, goals }, DATE);
    const featured = plan.blocks.map((b) => b.interest).filter(Boolean);
    for (const g of goals) expect(featured).toContain(g.label);
    expect(plan.blocks.length).toBeGreaterThan(7); // structural + 4 goals
  });

  it("places work blocks only on the profile's work days", () => {
    const schedule = buildBaseSchedule(profile);
    const work = schedule.filter((b) => b.kind === "work");
    expect(work.length).toBeGreaterThan(0);
    for (const w of work) expect(w.rrule).toContain("BYDAY=MO,TU,WE,TH,FR");
  });

  it("applies per-day overrides: exclude drops, modify patches", () => {
    const schedule = buildBaseSchedule({ ...profile, goals });
    const overrides: DayOverride[] = [
      {
        id: "o1",
        date: DATE,
        uid: "goal-game",
        op: "exclude",
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
      {
        id: "o2",
        date: DATE,
        uid: "goal-piano",
        op: "modify",
        patch: { title: "Piano (recital prep)" },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
    ];
    const plan = expandSchedule(
      schedule,
      { ...profile, goals },
      DATE,
      undefined,
      overrides,
    );
    expect(plan.blocks.some((b) => b.interest === "game")).toBe(false);
    expect(plan.blocks.some((b) => b.title === "Piano (recital prep)")).toBe(
      true,
    );
  });

  it("tags blocks with uid + recurring; one-off adds are non-recurring & can overlap", () => {
    const schedule = buildBaseSchedule(profile);
    const overrides: DayOverride[] = [
      {
        id: "a1",
        date: DATE,
        uid: "evt-commute",
        op: "add",
        patch: { title: "Commute", startLocal: "08:30", durationMin: 30 },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
      {
        id: "a2",
        date: DATE,
        uid: "evt-animalcrossing",
        op: "add",
        patch: {
          title: "Animal Crossing",
          startLocal: "08:30",
          durationMin: 30,
        },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
    ];
    const plan = expandSchedule(schedule, profile, DATE, undefined, overrides);
    // Recurring schedule blocks carry their uid and recurring=true.
    const work = plan.blocks.find((b) => b.uid === "gentle-start");
    expect(work?.recurring).toBe(true);
    // Two one-off adds at the same time both appear and are non-recurring.
    const commute = plan.blocks.find((b) => b.uid === "evt-commute");
    const game = plan.blocks.find((b) => b.uid === "evt-animalcrossing");
    expect(commute?.recurring).toBe(false);
    expect(game?.recurring).toBe(false);
    expect(commute?.start).toBe(game?.start); // simultaneous
  });
});

describe("generateDayPlan", () => {
  it("returns a schema-valid GeneratedDayPlan", () => {
    const plan = generateDayPlan(
      {
        ...profile,
        goals: [
          {
            label: "guitar",
            activityType: "focus",
            cadencePerWeek: 7,
            durationMin: 45,
          },
        ],
      },
      DATE,
    );
    expect(() => GeneratedDayPlan.parse(plan)).not.toThrow();
    expect(plan.energyCurve.length).toBe(48);
    expect(plan.blocks.length).toBeGreaterThanOrEqual(5);
    expect(plan.blocks.some((b) => b.interest === "guitar")).toBe(true);
    expect(plan.targetEvents).toBe(plan.blocks.length); // informational, not a cap
  });
});

describe("event budget (advisory, not a cap)", () => {
  it("scales the comfortable target with the waking window, clamped to [5, 9]", () => {
    expect(idealEventCount({ ...profile, wake: "07:00", sleep: "23:00" })).toBe(
      7,
    );
    expect(idealEventCount({ ...profile, wake: "09:00", sleep: "20:00" })).toBe(
      5,
    );
    expect(idealEventCount({ ...profile, wake: "02:00", sleep: "00:00" })).toBe(
      9,
    );
  });

  it("nudges older adults down a notch", () => {
    expect(idealEventCount({ ...profile, age: 70 })).toBe(
      idealEventCount({ ...profile, age: 30 }) - 1,
    );
  });

  it("exposes sane advisory rails", () => {
    const b = eventBudget({ ...profile, wake: "07:00", sleep: "23:00" });
    expect(b.maxFocus).toBeGreaterThanOrEqual(1);
    expect(b.min).toBe(5);
    expect(b.max).toBe(9);
    expect(b.minBlockMin).toBe(30);
  });
});
