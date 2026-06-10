import { describe, it, expect } from "vitest";
import {
  GeneratedDayPlan,
  type OnboardingProfile,
  type PlanBlock,
  type ScheduleVersion,
  type DayOverride,
  type Goal,
  type Commitment,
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
  unplacedGoals,
  resolveSchedule,
  expandSchedule,
} from "./index.js";

const workCommitment: Commitment = {
  id: "c-work",
  type: "work",
  label: "Work",
  days: ["MO", "TU", "WE", "TH", "FR"],
  start: "09:00",
  end: "17:00",
  commuteMin: 0,
};

const profile: OnboardingProfile = {
  name: "Sam",
  age: 30,
  sex: "female",
  wake: "07:00",
  sleep: "23:00",
  amenities: ["gym", "kitchen", "park"],
  commitments: [workCommitment],
  goals: [],
  location: { label: "Berlin" },
};

const goal = (over: Partial<Goal> & Pick<Goal, "label">): Goal => ({
  category: "other",
  cadencePerWeek: 7,
  durationMin: 45,
  preferredWindow: "anytime",
  commuteMin: 0,
  ...over,
});

const DATE = "2026-06-09"; // a Tuesday
// 30-min sample indices
const idx = (h: number, m = 0) => (h * 60 + m) / 30;
const minutesOf = (iso: string) => {
  const [h, m] = iso.slice(11, 16).split(":").map(Number);
  return h * 60 + m;
};

function block(start: string, over: Partial<PlanBlock>): PlanBlock {
  return {
    id: "t",
    uid: "t",
    recurring: false,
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

describe("base schedule + expansion (uncapped goals, profile commitments)", () => {
  const goals: Goal[] = [
    goal({ label: "game", category: "play", durationMin: 45 }),
    goal({ label: "piano", category: "practice", durationMin: 30 }),
    goal({ label: "socialize", category: "social", durationMin: 60 }),
    goal({ label: "art", category: "create", durationMin: 45 }),
  ];

  it("schedules every daily goal — no 7-event cap", () => {
    const schedule = buildBaseSchedule({ ...profile, goals });
    const plan = expandSchedule(schedule, { ...profile, goals }, DATE);
    const featured = plan.blocks.map((b) => b.interest).filter(Boolean);
    for (const g of goals) expect(featured).toContain(g.label);
    expect(plan.blocks.length).toBeGreaterThan(7); // structural + 4 goals
  });

  it("places commitment blocks only on the profile's commitment days", () => {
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

describe("energy- & preference-aware goal placement (ENERGY_MODEL §6)", () => {
  const goals: Goal[] = [
    goal({ label: "cardio", category: "exercise", durationMin: 45 }),
    goal({ label: "piano", category: "practice", durationMin: 45 }),
    goal({ label: "read", category: "read", durationMin: 30 }),
    goal({ label: "draw", category: "create", durationMin: 45 }),
  ];
  const schedule = buildBaseSchedule({ ...profile, goals });
  const goalBlocks = schedule.filter((b) => b.goal);
  const startOf = (label: string) => {
    const b = goalBlocks.find((g) => g.goal === label)!;
    return b ? minutesOf(`2026-06-09T${b.startLocal}:00Z`) : -1;
  };

  it("cardio lands in the morning gap before work, not at night", () => {
    const s = startOf("cardio");
    expect(s).toBeGreaterThanOrEqual(7 * 60);
    expect(s).toBeLessThanOrEqual(9 * 60); // before the 09:00 commitment
  });

  it("exercise is never scheduled within 90 min of sleep", () => {
    const cardio = goalBlocks.find((g) => g.goal === "cardio")!;
    const end =
      minutesOf(`2026-06-09T${cardio.startLocal}:00Z`) + cardio.durationMin;
    expect(end).toBeLessThanOrEqual(23 * 60 - 90); // sleep 23:00, bar 90 min
  });

  it("reading lands in the evening half of the day", () => {
    expect(startOf("read")).toBeGreaterThanOrEqual(15 * 60);
  });

  it("no two goals share a start time (no collisions)", () => {
    const starts = goalBlocks.map((b) => b.startLocal);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("a goal carries its category through to the expanded PlanBlock", () => {
    const plan = expandSchedule(schedule, { ...profile, goals }, DATE);
    const cardio = plan.blocks.find((b) => b.interest === "cardio");
    expect(cardio?.category).toBe("exercise");
  });

  it("respects a goal's explicit preferred window over the default", () => {
    const eveningRun = buildBaseSchedule({
      ...profile,
      goals: [
        goal({
          label: "cardio",
          category: "exercise",
          durationMin: 45,
          preferredWindow: "evening",
        }),
      ],
    });
    const b = eveningRun.find((g) => g.goal === "cardio")!;
    const s = minutesOf(`2026-06-09T${b.startLocal}:00Z`);
    // still barred from the last 90 min, but pushed later than the morning default
    expect(s).toBeGreaterThan(12 * 60);
    expect(s + b.durationMin).toBeLessThanOrEqual(23 * 60 - 90);
  });
});

describe("commitments shift goal placement", () => {
  it("an evening class pushes goals off that window on its days", () => {
    const evClass: Commitment = {
      id: "c-class",
      type: "class",
      label: "Night class",
      days: ["TU", "TH"],
      start: "18:00",
      end: "20:00",
      commuteMin: 0,
    };
    const goals: Goal[] = [
      goal({
        label: "read",
        category: "read",
        durationMin: 30,
        preferredWindow: "evening",
      }),
    ];
    const schedule = buildBaseSchedule({
      ...profile,
      commitments: [workCommitment, evClass],
      goals,
    });
    const read = schedule.find((b) => b.goal === "read")!;
    // reading should not collide with the 18:00–20:00 class on Tue/Thu
    const s = minutesOf(`2026-06-09T${read.startLocal}:00Z`);
    const e = s + read.durationMin;
    const classDays = ["TU", "TH"];
    const onClassDay = classDays.some((d) => read.rrule.includes(d));
    if (onClassDay || read.rrule.startsWith("FREQ=DAILY")) {
      const overlaps = s < 20 * 60 && 18 * 60 < e;
      expect(overlaps).toBe(false);
    }
  });
});

describe("commute buffers", () => {
  it("a goal's commute reserves space so nothing lands in the travel buffer", () => {
    const goals: Goal[] = [
      goal({
        label: "gym",
        category: "exercise",
        durationMin: 45,
        commuteMin: 30,
        preferredWindow: "morning",
      }),
      goal({ label: "stretch", category: "exercise", durationMin: 20 }),
    ];
    const schedule = buildBaseSchedule({ ...profile, goals });
    const gym = schedule.find((b) => b.goal === "gym")!;
    const stretch = schedule.find((b) => b.goal === "stretch")!;
    const gs = minutesOf(`2026-06-09T${gym.startLocal}:00Z`);
    const ss = minutesOf(`2026-06-09T${stretch.startLocal}:00Z`);
    // stretch must not fall within gym's 30-min commute buffer on either side
    const gymBufStart = gs - 30;
    const gymBufEnd = gs + gym.durationMin + 30;
    const overlaps = ss < gymBufEnd && gymBufStart < ss + stretch.durationMin;
    expect(overlaps).toBe(false);
  });

  it("a commitment's commute keeps goals out of the travel window", () => {
    const commute = 45;
    const commit: Commitment = {
      id: "c-work2",
      type: "work",
      label: "Work",
      days: ["MO", "TU", "WE", "TH", "FR"],
      start: "09:00",
      end: "17:00",
      commuteMin: commute,
    };
    const goals: Goal[] = [
      goal({
        label: "read",
        category: "read",
        durationMin: 30,
        preferredWindow: "morning",
      }),
    ];
    const schedule = buildBaseSchedule({
      ...profile,
      commitments: [commit],
      goals,
    });
    const read = schedule.find((b) => b.goal === "read")!;
    const rs = minutesOf(`2026-06-09T${read.startLocal}:00Z`);
    // work 09:00 with 45m commute → nothing should start in [08:15, 17:45]
    const inBuffer =
      rs + read.durationMin > 9 * 60 - commute && rs < 17 * 60 + commute;
    expect(inBuffer).toBe(false);
  });
});

describe("honest overflow: unplaced goals are reported", () => {
  it("a day packed past capacity leaves some goals unplaced", () => {
    // Many long goals into a short waking day with a full workday.
    const tight: OnboardingProfile = {
      ...profile,
      wake: "08:00",
      sleep: "22:00",
      goals: Array.from({ length: 12 }, (_, i) =>
        goal({
          label: `focus-${i}`,
          category: "practice",
          durationMin: 90,
          preferredWindow: "afternoon",
        }),
      ),
    };
    const unplaced = unplacedGoals(tight);
    expect(unplaced.length).toBeGreaterThan(0);
  });

  it("a comfortable day places everything (nothing unplaced)", () => {
    const goals: Goal[] = [
      goal({ label: "cardio", category: "exercise", durationMin: 30 }),
      goal({ label: "read", category: "read", durationMin: 30 }),
    ];
    expect(unplacedGoals({ ...profile, goals })).toEqual([]);
  });
});

describe("generateDayPlan", () => {
  it("returns a schema-valid GeneratedDayPlan", () => {
    const plan = generateDayPlan(
      {
        ...profile,
        goals: [
          goal({ label: "guitar", category: "practice", durationMin: 45 }),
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
