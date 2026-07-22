import { describe, it, expect } from "vitest";
import {
  GeneratedDayPlan,
  essentialsToBreaks,
  type OnboardingProfile,
  type PlanBlock,
  type ScheduleVersion,
  type DayOverride,
  type Goal,
  type Commitment,
  type Project,
  type ProjectStep,
  precisionFor,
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
import { daysOfRrule } from "./time.js";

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
  amenities: [
    {
      label: "gym",
      category: "fitness",
      tags: ["indoor", "cardio", "strength"],
    },
  ],
  commitments: [workCommitment],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

describe("essentials", () => {
  it("user-set breakfast/lunch/dinner times move the meal anchors", () => {
    const pe: OnboardingProfile = {
      ...profile,
      commitments: [],
      essentials: { breakfast: "09:15", lunch: "14:00", dinner: "20:30" },
    };
    const sched = buildBaseSchedule(pe);
    const at = (uid: string) => sched.find((b) => b.uid === uid)!.startLocal;
    expect(at("break-breakfast")).toBe("09:15");
    expect(at("break-lunch")).toBe("14:00");
    expect(at("break-dinner")).toBe("20:30");
  });

  it("skipped meals are never scheduled, and lunch skip stops the workday split", () => {
    const pe: OnboardingProfile = {
      ...profile, // includes the 09:00–17:00 work commitment
      essentials: { skipBreakfast: true, skipLunch: true },
    };
    const sched = buildBaseSchedule(pe);
    expect(sched.find((b) => b.uid === "break-breakfast")).toBeUndefined();
    expect(sched.find((b) => b.uid === "break-lunch")).toBeUndefined();
    expect(sched.find((b) => b.uid === "break-dinner")).toBeDefined();
    // Without lunch the commitment stays whole instead of splitting around it.
    const work = sched.filter((b) => b.uid.startsWith("commit-"));
    expect(work).toHaveLength(1);
    expect(work[0].durationMin).toBe(8 * 60);
  });

  it("migrates the legacy meal anchors into breaks, times and skips intact", () => {
    // The three meals were once three fixed fields. Old rows still carry them,
    // so reading one has to produce the same day it always did — the fields
    // are gone from the UI, not from the database.
    expect(essentialsToBreaks({ lunch: "13:15", skipBreakfast: true })).toEqual(
      [
        {
          id: "breakfast",
          label: "Breakfast",
          kind: "meal",
          anchor: "morning",
          durationMin: 30,
          skip: true,
        },
        {
          id: "lunch",
          label: "Lunch",
          kind: "meal",
          anchor: "midday",
          durationMin: 45,
          at: "13:15",
        },
        {
          id: "dinner",
          label: "Dinner",
          kind: "meal",
          anchor: "evening",
          durationMin: 45,
        },
      ],
    );
    // Idempotent: a profile already on breaks is returned untouched.
    const breaks = [
      {
        id: "c",
        label: "Coffee",
        kind: "drink" as const,
        anchor: "morning" as const,
      },
    ];
    expect(essentialsToBreaks({ breaks })).toBe(breaks);
  });

  it("schedules a break that is nobody's idea of a meal", () => {
    const pe: OnboardingProfile = {
      ...profile,
      commitments: [],
      essentials: {
        breaks: [
          {
            id: "coffee",
            label: "Coffee",
            kind: "drink",
            anchor: "morning",
            at: "10:30",
            caffeineMg: 130,
          },
          {
            id: "smoke",
            label: "Step outside",
            kind: "pause",
            anchor: "midday",
            at: "15:00",
          },
        ],
      },
    };
    const sched = buildBaseSchedule(pe);
    const coffee = sched.find((b) => b.uid === "break-coffee")!;
    const smoke = sched.find((b) => b.uid === "break-smoke")!;
    expect(coffee.startLocal).toBe("10:30");
    expect(coffee.durationMin).toBe(15); // the drink default
    expect(coffee.caffeineMg).toBe(130);
    expect(smoke.startLocal).toBe("15:00");
    expect(smoke.durationMin).toBe(10); // the pause default
    // Both are breaks, and neither is treated as less of one than a meal.
    expect(coffee.kind).toBe("break");
    expect(smoke.kind).toBe("break");
    // No meals configured at all → no meal is invented on the user's behalf.
    expect(sched.some((b) => b.uid === "break-lunch")).toBe(false);
  });

  it("nudges auto-placed breaks off each other instead of stacking them", () => {
    const pe: OnboardingProfile = {
      ...profile,
      commitments: [],
      essentials: {
        breaks: [
          { id: "a", label: "Tea", kind: "drink", anchor: "midday" },
          { id: "b", label: "Coffee", kind: "drink", anchor: "midday" },
          { id: "c", label: "Water", kind: "drink", anchor: "midday" },
        ],
      },
    };
    const sched = buildBaseSchedule(pe);
    const starts = ["a", "b", "c"]
      .map((id) => sched.find((x) => x.uid === `break-${id}`)!.startLocal)
      .sort();
    expect(new Set(starts).size).toBe(3);
  });

  it("a pinned break stays pinned even when it collides", () => {
    // A time the user typed is a statement, not a suggestion — the engine
    // never quietly relocates one, which is the whole reason auto and pinned
    // are different things.
    const pe: OnboardingProfile = {
      ...profile,
      commitments: [],
      essentials: {
        breaks: [
          {
            id: "a",
            label: "Tea",
            kind: "drink",
            anchor: "midday",
            at: "13:00",
          },
          {
            id: "b",
            label: "Coffee",
            kind: "drink",
            anchor: "midday",
            at: "13:00",
          },
        ],
      },
    };
    const sched = buildBaseSchedule(pe);
    expect(sched.find((b) => b.uid === "break-a")!.startLocal).toBe("13:00");
    expect(sched.find((b) => b.uid === "break-b")!.startLocal).toBe("13:00");
  });

  it("the newest of two same-day schedule versions wins", () => {
    const mk = (createdAt: string, lunchStart: string): ScheduleVersion => ({
      id: createdAt,
      priority: 0,
      validFrom: "2026-06-10",
      validUntil: null,
      source: "profile",
      createdAt,
      blocks: buildBaseSchedule({
        ...profile,
        commitments: [],
        essentials: { lunch: lunchStart },
      }),
    });
    const older = mk("2026-06-10T08:00:00.000Z", "12:00");
    const newer = mk("2026-06-10T12:00:00.000Z", "14:30");
    const picked = resolveSchedule([older, newer], "2026-06-11");
    expect(
      picked?.blocks.find((b) => b.uid === "break-lunch")?.startLocal,
    ).toBe("14:30");
    // Order in the array must not matter.
    const picked2 = resolveSchedule([newer, older], "2026-06-11");
    expect(picked2?.createdAt).toBe(newer.createdAt);
  });

  it("an essentials typo is clamped into the waking day", () => {
    const pe: OnboardingProfile = {
      ...profile,
      commitments: [],
      essentials: { breakfast: "03:00" }, // pre-wake → lands after midnight cap
    };
    const sched = buildBaseSchedule(pe);
    const b = sched.find((x) => x.uid === "break-breakfast")!;
    // 03:00 reads as after-midnight (wake 07:00 → +1440), clamped to day end - 30.
    expect(b.startLocal >= "07:30" || b.startLocal <= "23:59").toBe(true);
    const m =
      Number(b.startLocal.slice(0, 2)) * 60 + Number(b.startLocal.slice(3));
    expect(m).toBeGreaterThanOrEqual(7 * 60 + 30);
  });
});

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
    goal({ label: "game", category: "play", durationMin: 30 }),
    goal({ label: "piano", category: "practice", durationMin: 30 }),
    goal({ label: "socialize", category: "social", durationMin: 45 }),
    goal({ label: "art", category: "create", durationMin: 30 }),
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
    goal({ label: "cardio", category: "exercise", durationMin: 30 }),
    goal({ label: "piano", category: "practice", durationMin: 30 }),
    goal({ label: "read", category: "read", durationMin: 30 }),
    goal({ label: "draw", category: "create", durationMin: 30 }),
  ];
  const schedule = buildBaseSchedule({ ...profile, goals });
  const goalBlocks = schedule.filter((b) => b.goal);
  const startOf = (label: string) => {
    const b = goalBlocks.find((g) => g.goal === label)!;
    return b ? minutesOf(`2026-06-09T${b.startLocal}:00Z`) : -1;
  };

  it("cardio yields the cramped pre-work morning to a sane later slot", () => {
    // Wake 07:00, work 09:00: after the inertia buffer, gentle start, and
    // breakfast there is no real morning gap on WORK days — cardio must NOT
    // be crammed before work (the old earliest-wins bug) and must respect the
    // sleep bar. Free days are a different story: the morning is cardio's
    // window, so weekend sittings are allowed (encouraged) to take it.
    const cardios = goalBlocks.filter((g) => g.goal === "cardio");
    expect(cardios.length).toBeGreaterThan(0);
    // The window-first pass must not cost coverage: daily cardio still lands
    // all 7 days (weekend sittings + a work-day sitting), never weekend-only.
    const covered = new Set(cardios.flatMap((b) => daysOfRrule(b.rrule)));
    expect(covered.size).toBe(7);
    for (const b of cardios) {
      const s = minutesOf(`2026-06-09T${b.startLocal}:00Z`);
      expect(s).toBeGreaterThanOrEqual(8 * 60 + 30); // never inside the wake-up ramp
      const onWorkDay = daysOfRrule(b.rrule).some((d) =>
        workCommitment.days.includes(d),
      );
      if (onWorkDay) expect(s).toBeGreaterThanOrEqual(17 * 60); // after the workday
    }
  });

  it("cardio takes the morning when there is a real gap before work", () => {
    const lateWork: Commitment = { ...workCommitment, start: "10:30" };
    const sched = buildBaseSchedule({
      ...profile,
      commitments: [lateWork],
      goals: [goal({ label: "cardio", category: "exercise", durationMin: 45 })],
    });
    const b = sched.find((g) => g.goal === "cardio")!;
    const s = minutesOf(`2026-06-09T${b.startLocal}:00Z`);
    expect(s).toBeGreaterThanOrEqual(8 * 60 + 30); // after breakfast
    expect(s + 45).toBeLessThanOrEqual(10 * 60 + 30); // before work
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

  it("creative work defaults to the evening, never the pre-work scramble", () => {
    const s = startOf("draw");
    expect(s).toBeGreaterThanOrEqual(17 * 60);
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
    // Work 09:00–17:00 with a 45m commute → on WORK days nothing may start in
    // [08:15, 17:45]. Days without the commitment have no travel window, so a
    // weekend sitting honoring the explicit morning preference is exempt.
    const reads = schedule.filter((b) => b.goal === "read");
    expect(reads.length).toBeGreaterThan(0);
    // Guard against a vacuous pass: daily reading keeps full coverage, so
    // work-day sittings exist and the travel-window assertion below bites.
    const covered = new Set(reads.flatMap((b) => daysOfRrule(b.rrule)));
    expect(covered.size).toBe(7);
    for (const b of reads) {
      const onWorkDay = daysOfRrule(b.rrule).some((d) =>
        commit.days.includes(d),
      );
      if (!onWorkDay) continue;
      const rs = minutesOf(`2026-06-09T${b.startLocal}:00Z`);
      const inBuffer =
        rs + b.durationMin > 9 * 60 - commute && rs < 17 * 60 + commute;
      expect(inBuffer).toBe(false);
    }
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

describe("per-day conflict resolution (resolve-day)", () => {
  const nightClass: Commitment = {
    id: "c-night",
    type: "class",
    label: "Night class",
    days: ["TU", "TH"],
    start: "21:00",
    end: "23:00",
    commuteMin: 0,
  };
  const p: OnboardingProfile = {
    ...profile,
    commitments: [workCommitment, nightClass],
  };

  it("wind-down yields to a 21–23 class: after it on class days, 22:00 otherwise", () => {
    const sched = buildBaseSchedule(p);
    const tue = expandSchedule(sched, p, "2026-06-09"); // TU — class night
    const wed = expandSchedule(sched, p, "2026-06-10"); // WE — free evening
    const wdTue = tue.blocks.find((b) => b.uid === "wind-down")!;
    const wdWed = wed.blocks.find((b) => b.uid === "wind-down")!;
    expect(wdTue.start.slice(11, 16)).toBe("23:00"); // after the class
    expect(wdWed.start.slice(11, 16)).toBe("22:00"); // ideal slot kept
    const cls = tue.blocks.find(
      (b) => b.kind === "work" && b.title === "Night class",
    )!;
    expect(minutesOf(wdTue.start)).toBeGreaterThanOrEqual(minutesOf(cls.end));
    expect(tue.conflictNotes.some((n) => /wind down/i.test(n))).toBe(true);
    expect(wed.conflictNotes).toEqual([]);
  });

  it("a resolved day never overlaps engine blocks with fixed obligations", () => {
    const goals: Goal[] = [
      goal({ label: "read", category: "read", durationMin: 30 }),
      goal({ label: "stretch", category: "exercise", durationMin: 20 }),
    ];
    const pg: OnboardingProfile = { ...p, goals };
    const sched = buildBaseSchedule(pg);
    for (const date of [
      "2026-06-08",
      "2026-06-09",
      "2026-06-10",
      "2026-06-11",
    ]) {
      const plan = expandSchedule(sched, pg, date);
      const fixed = plan.blocks.filter((b) => b.kind === "work");
      const mobile = plan.blocks.filter(
        (b) => b.kind !== "work" && b.recurring,
      );
      for (const f of fixed) {
        for (const m of mobile) {
          const overlap =
            minutesOf(m.start) < minutesOf(f.end) &&
            minutesOf(f.start) < minutesOf(m.end);
          expect(
            overlap,
            `${m.title} (${m.start.slice(11, 16)}) overlaps ${f.title} on ${date}`,
          ).toBe(false);
        }
      }
    }
  });

  it("a user-placed one-off stays put; meals coexist instead of fleeing", () => {
    const sched = buildBaseSchedule(profile);
    const overrides: DayOverride[] = [
      {
        id: "a1",
        date: DATE,
        uid: "evt-meeting",
        op: "add",
        patch: {
          title: "Watch an episode",
          startLocal: "08:00",
          durationMin: 30,
        },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
    ];
    const plan = expandSchedule(sched, profile, DATE, undefined, overrides);
    const meeting = plan.blocks.find((b) => b.uid === "evt-meeting")!;
    expect(meeting.start.slice(11, 16)).toBe("08:00"); // user choice untouched
    const breakfast = plan.blocks.find((b) => b.uid === "break-breakfast")!;
    // Eating while watching is a feature: the meal does NOT dodge a soft
    // user-placed block — both render side-by-side.
    expect(breakfast.start.slice(11, 16)).toBe("08:00");
  });

  it("meals still dodge hard obligations (work-kind adds)", () => {
    const sched = buildBaseSchedule(profile);
    const overrides: DayOverride[] = [
      {
        id: "a2",
        date: DATE,
        uid: "evt-standup",
        op: "add",
        patch: {
          title: "Standup",
          kind: "work",
          startLocal: "08:00",
          durationMin: 30,
        },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
    ];
    const plan = expandSchedule(sched, profile, DATE, undefined, overrides);
    const standup = plan.blocks.find((b) => b.uid === "evt-standup")!;
    const breakfast = plan.blocks.find((b) => b.uid === "break-breakfast");
    if (breakfast) {
      const overlap =
        minutesOf(breakfast.start) < minutesOf(standup.end) &&
        minutesOf(standup.start) < minutesOf(breakfast.end);
      expect(overlap).toBe(false); // a meeting is a meeting — meal moves
    }
  });

  it("a displaced goal's copy follows it across dayparts (no stale claims)", () => {
    // Copy claims the daypart a block SITS in, and day resolution can shift a
    // goal up to 3 h — the claim must be re-derived from the day's real start,
    // not inherited from the weekly ideal (the "morning lift at 7 PM" bug).
    const pd: OnboardingProfile = {
      ...profile,
      commitments: [],
      goals: [
        goal({
          label: "cardio",
          category: "exercise",
          durationMin: 30,
          preferredWindow: "afternoon",
        }),
      ],
    };
    const sched = buildBaseSchedule(pd);
    const base = sched.find((b) => b.uid === "goal-cardio")!;
    expect(base.startLocal).toBe("17:00"); // afternoon, per the window
    expect(base.recommendation).toBe(
      "Get moving. A session here resets the head.",
    );
    // A Saturday matinee shift blankets the whole afternoon window …
    const overrides: DayOverride[] = [
      {
        id: "a3",
        date: "2026-06-13",
        uid: "evt-matinee",
        op: "add",
        patch: {
          title: "Matinee shift",
          kind: "work",
          startLocal: "15:00",
          durationMin: 270,
        },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
    ];
    const plan = expandSchedule(sched, pd, "2026-06-13", undefined, overrides);
    const moved = plan.blocks.find((b) => b.uid === "goal-cardio")!;
    // … so cardio lands in the evening, and its copy says so.
    expect(minutesOf(moved.start)).toBeGreaterThanOrEqual(18 * 60);
    expect(moved.recommendation).toBe("Get moving. Shake the day off.");
  });
});

describe("anchors & day balance", () => {
  it("breakfast, lunch, dinner and a sleep-inertia buffer are part of every day", () => {
    const plan = expandSchedule(buildBaseSchedule(profile), profile, DATE);
    for (const uid of [
      "break-breakfast",
      "break-lunch",
      "break-dinner",
      "gentle-start",
      "wind-down",
    ]) {
      expect(
        plan.blocks.some((b) => b.uid === uid),
        uid,
      ).toBe(true);
    }
    // Nothing engine-placed starts inside the first 30 min after waking.
    for (const b of plan.blocks.filter(
      (x) => x.recurring && x.kind !== "work",
    )) {
      expect(minutesOf(b.start)).toBeGreaterThanOrEqual(7 * 60 + 30);
    }
  });

  it("dinner ends well before bed (≥2 h of daylight between fork and pillow)", () => {
    const plan = expandSchedule(buildBaseSchedule(profile), profile, DATE);
    const dinner = plan.blocks.find((b) => b.uid === "break-dinner")!;
    expect(minutesOf(dinner.end)).toBeLessThanOrEqual(23 * 60 - 105);
  });

  it("balance accounts the full 24 h", () => {
    const plan = expandSchedule(buildBaseSchedule(profile), profile, DATE);
    const b = plan.balance!;
    expect(b.sleepMin).toBe(8 * 60);
    expect(b.sleepMin + b.obligatedMin + b.personalMin + b.freeMin).toBe(1440);
  });
});

describe("weather + amenity substitution", () => {
  it("a rainy day reroutes movement through an indoor-cardio amenity", () => {
    const rain = { tempC: 12, code: 63, label: "rain" };
    const pg: OnboardingProfile = {
      ...profile,
      amenities: [
        { label: "Quest 3", category: "tech", tags: [] },
        { label: "Beat Saber", category: "game", tags: [] },
      ],
      goals: [goal({ label: "cardio", category: "exercise", durationMin: 30 })],
    };
    const plan = expandSchedule(buildBaseSchedule(pg), pg, DATE, rain);
    const cardio = plan.blocks.find((b) => b.interest === "cardio")!;
    expect(cardio.recommendation).toMatch(/Beat Saber/);
  });

  it("clear weather leaves recommendations alone", () => {
    const clear = { tempC: 21, code: 0, label: "clear sky" };
    const pg: OnboardingProfile = {
      ...profile,
      amenities: [{ label: "Beat Saber", category: "game", tags: [] }],
      goals: [goal({ label: "cardio", category: "exercise", durationMin: 30 })],
    };
    const plan = expandSchedule(buildBaseSchedule(pg), pg, DATE, clear);
    const cardio = plan.blocks.find((b) => b.interest === "cardio")!;
    expect(cardio.recommendation).not.toMatch(/Beat Saber/);
  });
});

describe("release suggestions", () => {
  it("a tracked release gets one suggested evening watch slot", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        releases: [
          {
            provider: "anilist",
            externalId: "1",
            kind: "anime",
            title: "Frieren",
            label: "Ep 5",
            releaseAt: `${DATE}T12:00:00Z`,
          },
        ],
      },
    );
    const rel = plan.blocks.find((b) => b.uid.startsWith("release-"));
    expect(rel).toBeTruthy();
    expect(rel!.recommendation).toMatch(/Frieren/);
    expect(minutesOf(rel!.start)).toBeGreaterThanOrEqual(15 * 60);
    expect(rel!.recurring).toBe(false);
  });

  it("a one-off add carries its outcome through to the plan block", () => {
    const overrides: DayOverride[] = [
      {
        id: "a1",
        date: DATE,
        uid: "evt-walk",
        op: "add",
        patch: {
          title: "Walk",
          startLocal: "18:00",
          durationMin: 30,
          outcome: "success",
        },
        source: "llm",
        createdAt: "2026-06-09T00:00:00Z",
      },
    ];
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      overrides,
    );
    expect(plan.blocks.find((b) => b.uid === "evt-walk")?.outcome).toBe(
      "success",
    );
  });

  it("no releases → no suggestion block", () => {
    const plan = expandSchedule(buildBaseSchedule(profile), profile, DATE);
    expect(plan.blocks.some((b) => b.uid.startsWith("release-"))).toBe(false);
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

// ── Scheduling granularity, from the register ──────────────────────────────
// docs/WELLBEING_EVIDENCE.md §4.2: a start time ALONE makes leisure feel like
// work (enjoyment 5.43 vs 5.83), and "we only set the start" is not a
// mitigation. Precision buys adherence and spends enjoyment.
//
// The engine's job here is TWO things, and neither is stamping the field.
// First: never write `PlanBlock.precision`, which is reserved for the person
// ("an explicit value is THE PERSON overriding that derivation"). Second: emit
// the `natures` the shared rule reads, so a surface deriving at read gets the
// right answer for every block the engine produces.

describe("PlanBlock.precision — derived at read, stamped only to inherit", () => {
  const DATE = "2026-06-08"; // a Monday
  const goal = (over: Partial<Goal>): Goal => ({
    label: "Thing",
    category: "practice",
    cadencePerWeek: 3,
    durationMin: 45,
    preferredWindow: "anytime",
    commuteMin: 0,
    ...over,
  });

  const planWith = (goals: Goal[]) =>
    generateDayPlan({ ...profile, goals }, DATE);

  // THE GUARD, with one sanctioned exception.
  //
  // `buildBaseSchedule` never writes this field: if it did, "carries a
  // precision" would stop meaning "something asked for this to be softer" and
  // no surface could tell an intention from a guess again.
  //
  // `placeProjectBlocks` does write it, in exactly one case — a session nested
  // inside a window-precision container inherits `window`, so a child is never
  // drawn finer than the thing it sits in (WELLBEING_EVIDENCE §4.2). It can
  // only ever make a block rougher, never sharper. This suite's fixtures carry
  // no projects, so nothing here can be stamped; the inheritance is pinned in
  // projects.test.ts.
  it("the base schedule never writes the field, on any block, ever", () => {
    const plan = planWith([
      goal({ label: "Game", category: "play" }),
      goal({ label: "Draw", category: "create", natures: ["personal"] }),
    ]);
    expect(plan.blocks.length).toBeGreaterThan(5);
    for (const b of plan.blocks) expect(b.precision).toBeUndefined();
  });

  it("emits natures a reader can derive a slot from: obligation", () => {
    const plan = planWith([]);
    const work = plan.blocks.filter((b) => b.uid.startsWith("commit-"));
    expect(work.length).toBeGreaterThan(0);
    for (const b of work) expect(precisionFor(b.natures)).toBe("slot");
  });

  it("emits natures a reader can derive a window from: leisure", () => {
    const plan = planWith([goal({ label: "Game", category: "play" })]);
    const play = plan.blocks.find((b) => b.uid === "goal-game");
    expect(play).toBeDefined();
    expect(play!.natures).toContain("leisure");
    expect(precisionFor(play!.natures)).toBe("window");
  });

  it("obligation wins over leisure: you are still expected at the shift", () => {
    const plan = generateDayPlan(
      {
        ...profile,
        commitments: [
          { ...workCommitment, natures: ["obligation", "leisure"] },
        ],
      },
      DATE,
    );
    const work = plan.blocks.filter((b) => b.uid.startsWith("commit-"));
    expect(work.length).toBeGreaterThan(0);
    for (const b of work) expect(precisionFor(b.natures)).toBe("slot");
  });

  it("leaves a register-less block UNSTATED rather than resolving it to slot", () => {
    // `personal` says nothing about whether this is work, and resolving the
    // unstated to `slot` would time-stamp every rest block in existence.
    const plan = planWith([
      goal({ label: "Draw", category: "create", natures: ["personal"] }),
    ]);
    const draw = plan.blocks.find((b) => b.uid === "goal-draw");
    expect(draw).toBeDefined();
    expect(draw!.natures).toEqual(["personal"]);
    expect(precisionFor(draw!.natures)).toBeUndefined();
    expect(
      precisionFor(plan.blocks.find((b) => b.uid === "gentle-start")?.natures),
    ).toBeUndefined();
  });

  it("a break carries no register, so the rule alone cannot place it", () => {
    // §4.2 names the timed coffee break outright, but the answer is an
    // ACTIVITY inference, which `precisionFor` refuses to make. Callers handle
    // it explicitly — and must do so AFTER the register, so a break someone
    // declared an obligation is not overridden by the activity.
    const plan = planWith([]);
    const breaks = plan.blocks.filter((b) => b.kind === "break");
    expect(breaks.length).toBeGreaterThan(0);
    for (const b of breaks) {
      expect(precisionFor(b.natures)).toBeUndefined();
      expect(b.kind).toBe("break");
    }
  });
});

/**
 * One minute, one owner.
 *
 * `computeBalance` used to sum raw durations, so anything NESTED was counted on
 * top of the thing it sits inside rather than out of it. Nothing caught it:
 * these three cases all passed the suite while reporting more day than the day
 * has. The donut and the needs bars read this, so the error was visible to the
 * person every time they opened Today.
 */
describe("balance counts every minute exactly once", () => {
  const DAY = "2026-06-08"; // a Monday
  const bare = {
    ...profile,
    amenities: [],
    commitments: [],
    goals: [],
  } as OnboardingProfile;
  const proj = (over: Partial<Project> = {}): Project =>
    ({
      id: "P",
      title: "Report",
      status: "active",
      nature: ["obligation"],
      log: [],
      createdAt: "2026-06-01T10:00:00Z",
      ...over,
    }) as Project;
  const oneStep = (): ProjectStep =>
    ({
      id: "a",
      projectId: "P",
      title: "Draft",
      order: 0,
      dependsOn: [],
      status: "todo",
      loggedMin: 0,
      estimateMin: 60,
      createdAt: "2026-06-01T10:00:00Z",
    }) as unknown as ProjectStep;
  const artGoal = {
    label: "Digital art",
    category: "create",
    cadencePerWeek: 7,
    byDays: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
    durationMin: 120,
    preferredWindow: "anytime",
    commuteMin: 0,
    natures: ["personal", "leisure"],
  };

  it("a `during` session does not add an hour the person never worked", () => {
    const prof = {
      ...bare,
      commitments: [
        {
          id: "c-work",
          type: "work",
          label: "Work",
          days: ["MO", "TU", "WE", "TH", "FR"],
          start: "09:00",
          end: "17:00",
          commuteMin: 0,
        },
      ],
    } as unknown as OnboardingProfile;
    const plan = generateDayPlan(prof, DAY, undefined, {
      projects: [proj({ commitment: { id: "c-work", timing: "during" } })],
      projectSteps: { P: [oneStep()] },
      projectsRefDate: DAY,
    } as never);
    const session = plan.blocks.find((b) => b.uid?.startsWith("project-P-"));
    expect(
      session,
      "the session should be placed inside the workday",
    ).toBeDefined();
    // The workday is 09:00-17:00 split around a 45-minute lunch: 435 minutes.
    // The session sits INSIDE it, so it must not add to that.
    expect(plan.balance?.obligatedMin).toBe(435);
  });

  it("obligated work inside a leisure block comes OUT of leisure", () => {
    const prof = { ...bare, goals: [artGoal] } as unknown as OnboardingProfile;
    const plan = generateDayPlan(prof, DAY, undefined, {
      projects: [proj({ linkedGoalLabel: "Digital art" })],
      projectSteps: { P: [oneStep()] },
      projectsRefDate: DAY,
    } as never);
    const session = plan.blocks.find((b) => b.uid?.startsWith("project-P-"));
    expect(session?.parentUid).toBe("goal-digital-art");
    const worked = plan.balance!.obligatedMin;
    expect(worked).toBeGreaterThan(0);
    // The art block is 120 minutes. Whatever the session took is work now, so
    // leisure keeps the REST of it — never the whole thing as well.
    expect(plan.balance?.leisureMin).toBe(120 - worked);
  });

  it("a passion project retagged leisure gives its minutes back to leisure", () => {
    const prof = { ...bare, goals: [artGoal] } as unknown as OnboardingProfile;
    const plan = generateDayPlan(prof, DAY, undefined, {
      projects: [
        proj({
          linkedGoalLabel: "Digital art",
          nature: ["personal", "leisure"],
        }),
      ],
      projectSteps: { P: [oneStep()] },
      projectsRefDate: DAY,
    } as never);
    // The session's OWN register decides what its minutes are — the container
    // is never asked what its guest was doing.
    expect(plan.balance?.obligatedMin).toBe(0);
    expect(plan.balance?.leisureMin).toBe(120);
  });
});
