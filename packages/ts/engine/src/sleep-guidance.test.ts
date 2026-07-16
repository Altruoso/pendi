import { describe, it, expect } from "vitest";
import type { HealthSnapshot, OnboardingProfile } from "@pendi/types";
import {
  circularCenterMin,
  effectiveWakeMin,
  expandSchedule,
  buildBaseSchedule,
  healthInsights,
  melatoninWindow,
  napInertiaDips,
  napBoosts,
  applyWorkoutBoosts,
  sleepAnchors,
  sleepGuidance,
  sleepPatternFrom,
  workoutBoosts,
  SAMPLE_STEP,
} from "./index.js";

const profile: OnboardingProfile = {
  places: [],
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

const DATE = "2026-06-11";
const TZ = 0; // device-local == UTC keeps fixtures readable
const utc = (iso: string) => Date.parse(iso);
const hm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};

/** A stable night-shift pattern: sleeps ~06:00, wakes ~14:00. */
const nightShift = (over: Partial<HealthSnapshot> = {}): HealthSnapshot => ({
  capturedAt: utc(`${DATE}T16:00:00Z`),
  tzOffsetMin: TZ,
  nights: [],
  workouts: [],
  naps: [],
  pattern: {
    onsetMin: hm("06:00"),
    wakeMin: hm("14:00"),
    nights: 7,
    stable: true,
  },
  ...over,
});

const dayPerson = (over: Partial<HealthSnapshot> = {}): HealthSnapshot => ({
  capturedAt: utc(`${DATE}T20:00:00Z`),
  tzOffsetMin: TZ,
  nights: [],
  workouts: [],
  naps: [],
  pattern: {
    onsetMin: hm("23:30"),
    wakeMin: hm("07:20"),
    nights: 8,
    stable: true,
  },
  ...over,
});

describe("circular clock statistics", () => {
  it("centers across midnight: 23:30 & 00:30 → 00:00", () => {
    const { center } = circularCenterMin([hm("23:30"), hm("00:30")]);
    expect(center).toBe(0);
  });

  it("is exact for identical samples and robust to one outlier", () => {
    expect(
      circularCenterMin([hm("06:00"), hm("06:00"), hm("06:00")]).center,
    ).toBe(360);
    const { center } = circularCenterMin([
      hm("23:00"),
      hm("23:10"),
      hm("22:50"),
      hm("23:05"),
      hm("14:00"), // outlier
    ]);
    expect(Math.abs(center - hm("23:00"))).toBeLessThanOrEqual(20);
  });

  it("pattern stability: 5 tight nights stable, wide spread not", () => {
    const tight = Array.from({ length: 5 }, (_, i) => ({
      onsetMin: hm("06:00") + (i - 2) * 10,
      wakeMin: hm("14:00") + (i - 2) * 10,
    }));
    expect(sleepPatternFrom(tight)?.stable).toBe(true);
    const wild = Array.from({ length: 6 }, (_, i) => ({
      onsetMin: (i * 240) % 1440,
      wakeMin: (i * 240 + 480) % 1440,
    }));
    expect(sleepPatternFrom(wild)?.stable).toBe(false);
    expect(sleepPatternFrom(tight.slice(0, 2))).toBeUndefined();
  });
});

describe("rhythm anchors (night shift)", () => {
  it("a stable pattern re-anchors the physiology", () => {
    const a = sleepAnchors(profile, nightShift(), DATE);
    expect(a).toEqual({
      wakeMin: hm("14:00"),
      sleepMin: hm("06:00"),
      source: "observed",
    });
    // Melatonin window sits ~04:00–06:00, wrapping nothing here.
    expect(melatoninWindow(profile, nightShift(), DATE)).toEqual({
      startMin: hm("04:00"),
      endMin: hm("06:00"),
    });
    // No pattern → profile anchors, window 21:00–23:00 as before.
    expect(melatoninWindow(profile)).toEqual({
      startMin: hm("21:00"),
      endMin: hm("23:00"),
    });
  });

  it("accepts a device wake near the PATTERN, not the profile", () => {
    const snap = nightShift({
      lastNight: {
        start: utc(`${DATE}T06:10:00Z`),
        end: utc(`${DATE}T14:20:00Z`),
        asleepMin: 460,
        inBedMin: 490,
        efficiency: 0.94,
        wakeClock: "14:20",
      },
    });
    expect(effectiveWakeMin(profile, DATE, snap)).toBe(hm("14:20"));
    // Without the pattern the same wake is >3h from profile 07:00 → rejected.
    expect(
      effectiveWakeMin(profile, DATE, { ...snap, pattern: undefined }),
    ).toBeUndefined();
  });

  it("late-workout guard follows the observed bedtime", () => {
    // 05:00 workout = within 90 min of their 06:00 bedtime → no boost…
    const late = nightShift({
      workouts: [
        {
          start: utc(`${DATE}T04:20:00Z`),
          end: utc(`${DATE}T05:00:00Z`),
          activityType: "running",
          durationSec: 2400,
          kcal: 280,
        },
      ],
    });
    expect(workoutBoosts(late, profile, DATE)).toEqual([]);
    // …but a 21:00 workout (mid-"day" for them) boosts fine.
    const evening = nightShift({
      workouts: [
        {
          start: utc(`${DATE}T20:20:00Z`),
          end: utc(`${DATE}T21:00:00Z`),
          activityType: "running",
          durationSec: 2400,
          kcal: 280,
        },
      ],
    });
    expect(workoutBoosts(evening, profile, DATE)).toHaveLength(1);
  });

  it("places the power nap inside the night-shifter's afternoon", () => {
    const debty = nightShift({
      sleepDebt: {
        hours: 6,
        index: 0.6,
        avgNightlyMin: 380,
        lastNightMin: 360,
        trend: "worsening",
      },
    });
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        health: debty,
      },
    );
    const nap = plan.blocks.find((b) => b.uid === "nap");
    expect(nap).toBeDefined();
    const startMin = hm(nap!.start.slice(11, 16));
    expect(startMin).toBeGreaterThanOrEqual(hm("18:00")); // wake 14:00 + 4h
    expect(startMin + 20).toBeLessThanOrEqual(hm("22:00")); // wake + 8h
  });
});

describe("post-nap inertia", () => {
  it("long naps dip first, lift later; short naps never dip", () => {
    const napped = dayPerson({
      naps: [
        {
          start: utc(`${DATE}T13:00:00Z`),
          end: utc(`${DATE}T13:45:00Z`),
          asleepMin: 45,
        },
      ],
    });
    const dips = napInertiaDips(napped, profile, DATE);
    expect(dips).toHaveLength(1);
    expect(dips[0].delta).toBeCloseTo(-0.26, 5);
    const flat = new Array(48).fill(0.5);
    const net = applyWorkoutBoosts(flat, [
      ...napBoosts(napped, profile, DATE),
      ...dips,
    ]);
    const at = (min: number) => net[Math.round(min / SAMPLE_STEP)];
    expect(at(hm("14:00"))).toBeLessThan(0.5); // 15 min after: inertia wins
    expect(at(hm("15:00"))).toBeGreaterThan(0.5); // 75 min after: lift wins
    const short = dayPerson({
      naps: [
        {
          start: utc(`${DATE}T13:00:00Z`),
          end: utc(`${DATE}T13:20:00Z`),
          asleepMin: 20,
        },
      ],
    });
    expect(napInertiaDips(short, profile, DATE)).toEqual([]);
  });
});

describe("groggy windows", () => {
  it("marks the main wake, stretched by a short night, plus long naps", async () => {
    const { groggyWindows } = await import("./index.js");
    // Default (no health): 45 min after profile wake.
    expect(groggyWindows(profile, undefined, DATE)).toEqual([
      { startMin: hm("07:00"), endMin: hm("07:45") },
    ]);
    // Short night + a 50-min nap: longer morning window + a nap window.
    const rough = dayPerson({
      lastNight: {
        start: utc("2026-06-11T01:30:00Z"),
        end: utc("2026-06-11T06:30:00Z"),
        asleepMin: 290,
        inBedMin: 300,
        efficiency: 0.96,
        wakeClock: "06:30",
      },
      naps: [
        {
          start: utc(`${DATE}T13:00:00Z`),
          end: utc(`${DATE}T13:50:00Z`),
          asleepMin: 50,
        },
      ],
    });
    const wins = groggyWindows(profile, rough, DATE);
    expect(wins[0].startMin).toBe(hm("06:30")); // anchored to the device wake
    expect(wins[0].endMin).toBeGreaterThan(hm("07:15")); // stretched past 45
    expect(wins[1]).toEqual({ startMin: hm("13:50"), endMin: hm("14:20") });
    // Short naps never get a groggy window.
    const brief = dayPerson({
      naps: [
        {
          start: utc(`${DATE}T13:00:00Z`),
          end: utc(`${DATE}T13:20:00Z`),
          asleepMin: 20,
        },
      ],
    });
    expect(groggyWindows(profile, brief, DATE)).toHaveLength(1);
  });
});

describe("sleep guidance", () => {
  const debt = {
    hours: 8,
    index: 0.8,
    avgNightlyMin: 360,
    lastNightMin: 330,
    trend: "worsening" as const,
  };

  it("ONE late night never moves the recommendation — the target holds", () => {
    // The reported bug: slept 02:30→08:30 once; the median (and therefore
    // the recommendation) must stay at the user's 23:00/07:00 target.
    const oneBadNight: HealthSnapshot = {
      capturedAt: utc(`${DATE}T09:00:00Z`),
      tzOffsetMin: TZ,
      // A week of ~23:00 nights — last night's 02:30 barely nudges the median.
      pattern: {
        onsetMin: hm("23:05"),
        wakeMin: hm("07:05"),
        nights: 7,
        stable: true,
      },
      lastNight: {
        start: utc(`${DATE}T02:30:00Z`),
        end: utc(`${DATE}T08:30:00Z`),
        asleepMin: 350,
        inBedMin: 360,
        efficiency: 0.97,
        wakeClock: "08:30",
      },
      nights: [{ date: DATE, asleepMin: 350 }],
      sleepDebt: {
        hours: 2,
        index: 0.2,
        avgNightlyMin: 450,
        lastNightMin: 350,
        trend: "steady",
      },
      workouts: [],
      naps: [],
    };
    const g = sleepGuidance(
      oneBadNight,
      profile,
      utc(`${DATE}T09:00:00Z`),
      "05:19",
    );
    expect(g.state).toBe("upcoming"); // morning after — never "sliding"
    expect(g.basis).toBe("profile"); // median ≈ target → target leads
    // 23:00 minus a small debt advance — NEVER 04:00.
    expect(g.bedtimeMin).toBeGreaterThanOrEqual(hm("22:45"));
    expect(g.bedtimeMin).toBeLessThanOrEqual(hm("23:00"));
    expect(g.wakeMin).toBe((g.bedtimeMin + 480) % 1440); // ≈ 07:00, not 12:00
  });

  it("chronic drift walks back ≤30 min/night toward the target", () => {
    const drifted = dayPerson({
      pattern: {
        onsetMin: hm("01:30"),
        wakeMin: hm("09:30"),
        nights: 8,
        stable: true,
      },
    });
    const g = sleepGuidance(
      drifted,
      profile,
      utc(`${DATE}T20:00:00Z`),
      "05:30",
    );
    expect(g.basis).toBe("observed");
    expect(g.bedtimeMin).toBe(hm("01:00")); // one step toward 23:00, no more
    // Extreme drift still only steps once — and never recommends LATER.
    const extreme = dayPerson({
      pattern: {
        onsetMin: hm("04:00"),
        wakeMin: hm("12:00"),
        nights: 8,
        stable: true,
      },
    });
    const g2 = sleepGuidance(
      extreme,
      profile,
      utc(`${DATE}T20:00:00Z`),
      "05:30",
    );
    expect(g2.bedtimeMin).toBe(hm("03:30"));
  });

  it("just woke → never sliding, even right after a late wake", () => {
    const justUp = dayPerson({
      lastNight: {
        start: utc(`${DATE}T02:30:00Z`),
        end: utc(`${DATE}T08:30:00Z`),
        asleepMin: 350,
        inBedMin: 360,
        efficiency: 0.97,
        wakeClock: "08:30",
      },
    });
    const g = sleepGuidance(justUp, profile, utc(`${DATE}T08:45:00Z`), "05:30");
    expect(g.state).toBe("upcoming");
  });

  it("debt advances bedtime modestly — regularity beats heroics", () => {
    const g = sleepGuidance(
      dayPerson({ sleepDebt: debt }),
      profile,
      utc(`${DATE}T20:00:00Z`),
      "05:30",
    );
    // dayPerson median 23:30 is within a step of the 23:00 target → target
    // leads; debt 0.8 pulls 24 min earlier, floored well above 22:15.
    expect(g.basis).toBe("profile");
    expect(g.state).toBe("upcoming");
    expect(g.bedtimeMin).toBe(hm("23:00") - 24);
    expect(g.melatonin).toEqual({ startMin: hm("21:30"), endMin: hm("23:30") });
    expect(g.wakeMin).toBe((g.bedtimeMin + 480) % 1440);
    expect(g.wakeNextDay).toBe(true);
  });

  it("a meaty late nap pushes bedtime out", () => {
    const napped = dayPerson({
      sleepDebt: debt,
      naps: [
        {
          start: utc(`${DATE}T19:00:00Z`),
          end: utc(`${DATE}T19:40:00Z`),
          asleepMin: 40,
        },
      ],
    });
    const g = sleepGuidance(napped, profile, utc(`${DATE}T20:00:00Z`), "05:30");
    expect(g.bedtimeMin).toBe(hm("23:00") - 24 + 30);
  });

  it("slides ahead of now in 15-min steps once the window passes", () => {
    const snap = dayPerson();
    const seq = ["23:20", "23:59", "01:30"].map((t) => {
      const ms =
        t < "07:00" ? utc(`2026-06-12T${t}:00Z`) : utc(`${DATE}T${t}:00Z`);
      return sleepGuidance(snap, profile, ms, "05:30");
    });
    expect(seq[0].state).toBe("sliding"); // 23:20 ≥ 23:30−15
    expect(seq[0].bedtimeMin).toBe(hm("00:00")); // ceil15(23:50)
    expect(seq[1].bedtimeMin).toBe(hm("00:30"));
    expect(seq[2].bedtimeMin).toBe(hm("02:00"));
    for (const g of seq) {
      expect(g.bedtimeMin % 15).toBe(0);
      // The wake suggestion shifts WITH the slid bedtime, full need intact.
      expect(g.wakeMin).toBe((g.bedtimeMin + 480) % 1440);
    }
    // …and the insight says both, so the user resets their alarm too.
    const sliding = healthInsights(snap, profile, utc("2026-06-12T00:30:00Z"));
    const insight = sliding.find((i) => i.kind === "bedtime");
    expect(insight?.body).toContain("01:00"); // slid bedtime (ceil15(00:30+30))
    expect(insight?.body).toContain("09:00"); // slid wake = bedtime + 8h
  });

  it("rolls to the next cycle at sunrise — but a night-shifter is never instantly cut off", () => {
    const dayG = sleepGuidance(
      dayPerson(),
      profile,
      utc(`2026-06-12T05:45:00Z`),
      "05:30",
    );
    expect(dayG.state).toBe("next-cycle");
    // The pair never disappears: it rolls forward to the coming cycle —
    // the regular bedtime, and the wake that follows it.
    expect(dayG.bedtimeMin).toBeGreaterThanOrEqual(0);
    expect(dayG.wakeMin).toBeGreaterThanOrEqual(0);
    // Night shift: base bed 06:00, sunrise 05:30 — the 8h cap protects them.
    const nightG = sleepGuidance(
      nightShift(),
      profile,
      utc(`${DATE}T06:30:00Z`),
      "05:30",
    );
    expect(nightG.state).toBe("sliding");
    expect(nightG.bedtimeMin).toBe(hm("07:00"));
    // Skipped the night entirely: tracked nights exist, none ended today,
    // and they're deep into the new cycle — through the night, wrapped.
    const skipped = nightShift({
      nights: [
        { date: "2026-06-09", asleepMin: 470 },
        { date: "2026-06-10", asleepMin: 455 },
      ],
    });
    const deepIn = sleepGuidance(
      skipped,
      profile,
      utc(`${DATE}T14:30:00Z`),
      "05:30",
    );
    expect(deepIn.state).toBe("next-cycle");
    // …and a missing last-night sync never hides guidance either.
    expect(deepIn.bedtimeMin).toBeGreaterThanOrEqual(0);
  });

  it("falls back to profile times without a stable pattern", () => {
    const g = sleepGuidance(undefined, profile, utc(`${DATE}T20:00:00Z`));
    expect(g.basis).toBe("profile");
    expect(g.bedtimeMin).toBe(hm("23:00"));
    expect(g.melatonin).toEqual({ startMin: hm("21:00"), endMin: hm("23:00") });
  });
});

describe("projected recovery cycles", () => {
  it("converges 30 min per night toward the target across future days", async () => {
    const { projectedSleepCycle } = await import("./index.js");
    const drifted = dayPerson({
      pattern: {
        onsetMin: hm("01:30"),
        wakeMin: hm("09:30"),
        nights: 8,
        stable: true,
      },
    });
    const beds = [0, 1, 2, 3, 4].map(
      (d) => projectedSleepCycle(drifted, profile, d).bedtimeMin,
    );
    // 01:30 drift → 01:00 → 00:30 → 00:00 → 23:30 → 23:00 (target, holds).
    expect(beds).toEqual([
      hm("01:00"),
      hm("00:30"),
      hm("00:00"),
      hm("23:30"),
      hm("23:00"),
    ]);
    expect(projectedSleepCycle(drifted, profile, 4).recovered).toBe(true);
    expect(projectedSleepCycle(drifted, profile, 9).bedtimeMin).toBe(
      hm("23:00"),
    );
    // Each night's wake follows its bedtime by the full need.
    const c1 = projectedSleepCycle(drifted, profile, 1);
    expect(c1.wakeMin).toBe((c1.bedtimeMin + 480) % 1440);
    // Melatonin tracks the projected onset.
    expect(c1.melatonin).toEqual({
      startMin: hm("22:30"),
      endMin: hm("00:30"),
    });
  });

  it("an on-target sleeper projects the target every night", async () => {
    const { projectedSleepCycle } = await import("./index.js");
    for (const d of [0, 1, 5]) {
      const c = projectedSleepCycle(dayPerson(), profile, d);
      expect(c.bedtimeMin).toBe(hm("23:00"));
      expect(c.recovered).toBe(true);
    }
  });
});

describe("detected workouts in the plan", () => {
  const debtFree = (over: Partial<HealthSnapshot> = {}): HealthSnapshot => ({
    capturedAt: utc(`${DATE}T16:00:00Z`),
    tzOffsetMin: TZ,
    nights: [],
    workouts: [],
    naps: [],
    ...over,
  });
  const run = (start: string, end: string) => ({
    start: utc(`${DATE}T${start}:00Z`),
    end: utc(`${DATE}T${end}:00Z`),
    activityType: "running",
    durationSec:
      (utc(`${DATE}T${end}:00Z`) - utc(`${DATE}T${start}:00Z`)) / 1000,
    kcal: 300,
  });

  it("an uncovered workout appears as a read-only detected block", () => {
    const snap = debtFree({ workouts: [run("13:35", "14:10")] });
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        health: snap,
      },
    );
    const fact = plan.blocks.find((b) => b.uid.startsWith("workout-"));
    expect(fact).toBeDefined();
    expect(fact!.title).toBe("Running · detected");
    expect(fact!.outcome).toBe("success");
    expect(fact!.expectedEnergyDelta).toBe(0); // kernel comes from §2b, not the block
    expect(fact!.start.slice(11, 16)).toBe("13:35");
  });

  it("a covered planned movement block is marked done — no extra fact block", () => {
    const goals = [
      {
        label: "Cardio",
        category: "exercise" as const,
        cadencePerWeek: 7,
        durationMin: 45,
        preferredWindow: "anytime" as const,
        commuteMin: 0,
      },
    ];
    const sched = buildBaseSchedule({ ...profile, goals });
    const cardio = sched.find((b) => b.uid.startsWith("goal-"));
    expect(cardio).toBeDefined();
    const s = cardio!.startLocal;
    const snap = debtFree({
      workouts: [
        {
          start: utc(`${DATE}T${s}:00Z`),
          end: utc(`${DATE}T${s}:00Z`) + cardio!.durationMin * 60_000,
          activityType: "running",
          durationSec: cardio!.durationMin * 60,
          kcal: 280,
        },
      ],
    });
    const plan = expandSchedule(
      sched,
      { ...profile, goals },
      DATE,
      undefined,
      [],
      {
        health: snap,
      },
    );
    const planned = plan.blocks.find((b) => b.uid === cardio!.uid);
    expect(planned?.outcome).toBe("success");
    expect(plan.blocks.some((b) => b.uid.startsWith("workout-"))).toBe(false);
  });

  it("a standalone workout credits the day's movement goal at any hour", () => {
    const goals = [
      {
        label: "Cardio",
        category: "exercise" as const,
        cadencePerWeek: 7,
        durationMin: 45,
        preferredWindow: "anytime" as const,
        commuteMin: 0,
      },
    ];
    const p = { ...profile, goals };
    const sched = buildBaseSchedule(p);
    const cardio = sched.find((b) => b.uid.startsWith("goal-"))!;
    // A run at a COMPLETELY different time than the planned slot.
    const offSlot = cardio.startLocal < "12:00" ? "18:00" : "08:05";
    const snap = debtFree({
      workouts: [
        {
          start: utc(`${DATE}T${offSlot}:00Z`),
          end: utc(`${DATE}T${offSlot}:00Z`) + 30 * 60_000,
          activityType: "running",
          durationSec: 1800,
          kcal: 290,
        },
      ],
    });
    const plan = expandSchedule(sched, p, DATE, undefined, [], {
      health: snap,
    });
    const goalBlock = plan.blocks.find((b) => b.uid === cardio.uid);
    expect(goalBlock?.outcome).toBe("success"); // goal satisfied off-schedule
    expect(plan.blocks.some((b) => b.uid.startsWith("workout-"))).toBe(true);
    expect(
      plan.conflictNotes.some((n) => n.includes("Cardio") && n.includes("run")),
    ).toBe(true);

    // …but a 10-minute stroll does NOT complete a 45-minute training goal.
    const stroll = debtFree({
      workouts: [
        {
          start: utc(`${DATE}T${offSlot}:00Z`),
          end: utc(`${DATE}T${offSlot}:00Z`) + 10 * 60_000,
          activityType: "walking",
          durationSec: 600,
          kcal: 35,
        },
      ],
    });
    const plan2 = expandSchedule(sched, p, DATE, undefined, [], {
      health: stroll,
    });
    expect(
      plan2.blocks.find((b) => b.uid === cardio.uid)?.outcome,
    ).toBeUndefined();
  });

  it("a run-over leisure block relocates — or gets the honest let-go", () => {
    const sched = buildBaseSchedule(profile);
    // A one-off gaming session 13:30–14:15, then a workout right over it.
    const overrides = [
      {
        id: `${DATE}:game`,
        date: DATE,
        uid: "game",
        op: "add" as const,
        patch: {
          title: "Singleplayer run",
          kind: "personal" as const,
          activityType: "leisure" as const,
          startLocal: "13:30",
          durationMin: 45,
        },
        source: "user" as const,
        createdAt: `${DATE}T10:00:00Z`,
      },
    ];
    const snap = debtFree({ workouts: [run("13:25", "14:20")] });
    const plan = expandSchedule(sched, profile, DATE, undefined, overrides, {
      health: snap,
    });
    const game = plan.blocks.find((b) => b.uid === "game");
    expect(game).toBeDefined();
    // Relocated past the workout, not overlapping anything.
    expect(game!.start.slice(11, 16) >= "14:20").toBe(true);
    expect(game!.outcome).toBeUndefined();
    expect(plan.conflictNotes.some((n) => n.includes("Singleplayer run"))).toBe(
      true,
    );
    // And the workout itself is on the timeline.
    expect(plan.blocks.some((b) => b.uid.startsWith("workout-"))).toBe(true);
  });
});

describe("one-off wake override", () => {
  it("back-plans tonight's bedtime from tomorrow's explicit wake", () => {
    // Marathon at 05:00 tomorrow → lights out by 21:00, full need kept.
    const g = sleepGuidance(
      dayPerson(),
      profile,
      utc(`${DATE}T19:00:00Z`),
      "05:30",
      {
        nextWakeMin: hm("05:00"),
      },
    );
    expect(g.bedtimeMin).toBe(hm("21:00"));
    expect(g.wakeMin).toBe(hm("05:00"));
    // A LATER wake never pushes the bedtime later than normal.
    const lateWake = sleepGuidance(
      dayPerson(),
      profile,
      utc(`${DATE}T19:00:00Z`),
      "05:30",
      {
        nextWakeMin: hm("09:30"),
      },
    );
    expect(lateWake.bedtimeMin).toBe(hm("23:00"));
  });

  it("the engine re-anchors a day to its wake override", async () => {
    const { expandSchedule: expand, buildBaseSchedule: build } = await import(
      "./index.js"
    );
    const overrides = [
      {
        id: `${DATE}:wake`,
        date: DATE,
        uid: "wake",
        op: "modify" as const,
        patch: { startLocal: "05:00" },
        source: "llm" as const,
        createdAt: `${DATE}T08:00:00Z`,
      },
    ];
    const plan = expand(build(profile), profile, DATE, undefined, overrides);
    expect(plan.wakeOverride).toBe("05:00");
    // The curve is awake (above the rest floor) at 05:30 now.
    const at0530 = plan.energyCurve.find((p) => p.minutes === hm("05:30"));
    expect(at0530!.value).toBeGreaterThan(0.05);
    // And tomorrow's override echoes through for back-planning.
    const plan2 = expand(build(profile), profile, DATE, undefined, [], {
      nextWakeOverride: "05:00",
    });
    expect(plan2.nextWakeOverride).toBe("05:00");
  });
});

describe("partial entrainment (§2d)", () => {
  it("λ: consistency raises it, flipping drags it, no data → base", async () => {
    const { entrainmentLambda } = await import("./index.js");
    expect(entrainmentLambda(undefined)).toBe(0.25);
    const tight = {
      onsetMin: hm("06:00"),
      wakeMin: hm("14:00"),
      nights: 14,
      stable: true,
      spreadMin: 15,
      flipping: false,
    };
    expect(entrainmentLambda(tight)).toBeCloseTo(
      0.25 + 0.45 * (1 - 15 / 90),
      2,
    );
    const flippy = { ...tight, flipping: true };
    expect(entrainmentLambda(flippy)).toBeCloseTo(
      entrainmentLambda(tight) - 0.2,
      5,
    );
    const sparse = { ...tight, nights: 3 };
    expect(entrainmentLambda(sparse)).toBe(0.25); // below minNights
  });

  it("natural chronotype passes whole; work-imposed excess is attenuated", async () => {
    const { circadianPhaseShift, healthAdjustedBaseline } = await import(
      "./index.js"
    );
    // An owl (profile mid-sleep 05:00, +2h from reference) keeps the full shift.
    const owl = { ...profile, wake: "09:00", sleep: "01:00" };
    expect(circadianPhaseShift(owl, undefined, DATE)).toBe(120);
    // A night-shift profile (mid-sleep 10:00, +7h): 3.5h chronotype range
    // passes, only λ·(rest) of the imposed excess follows — never the full 420.
    const shift = { ...profile, wake: "14:00", sleep: "06:00" };
    const noData = circadianPhaseShift(shift, undefined, DATE);
    expect(noData).toBeCloseTo(210 + 0.25 * 210, 5);
    // A stable consistent pattern raises λ → the clock has adjusted further.
    const consistent = nightShift({
      pattern: {
        onsetMin: hm("06:00"),
        wakeMin: hm("14:00"),
        nights: 14,
        stable: true,
        spreadMin: 15,
        flipping: false,
      },
    });
    const withData = circadianPhaseShift(shift, consistent, DATE);
    expect(withData).toBeGreaterThan(noData);
    expect(withData).toBeLessThan(420); // never fully entrained
    // The curve actually changes: same profile, with vs without the pattern.
    const a = healthAdjustedBaseline(shift, DATE);
    const b = healthAdjustedBaseline(shift, DATE, { health: consistent });
    expect(a).not.toEqual(b);
  });

  it("detects a flipping schedule from bimodal onsets", async () => {
    const { sleepPatternFrom } = await import("./index.js");
    // 4 shift nights sleeping ~06:00 + 3 days off sleeping ~23:30.
    const flip = sleepPatternFrom([
      ...[0, 10, -10, 5].map((d) => ({
        onsetMin: hm("06:00") + d,
        wakeMin: hm("14:00") + d,
      })),
      ...[0, 15, -15].map((d) => ({
        onsetMin: hm("23:30") + d,
        wakeMin: hm("07:30") + d,
      })),
    ]);
    expect(flip?.flipping).toBe(true);
    const steady = sleepPatternFrom(
      [0, 10, -10, 5, -5, 15].map((d) => ({
        onsetMin: hm("06:00") + d,
        wakeMin: hm("14:00") + d,
      })),
    );
    expect(steady?.flipping).toBe(false);
    expect(steady?.spreadMin).toBeLessThanOrEqual(20);
  });

  it("projections expect day sleep to run short", async () => {
    const { projectedSleepCycle } = await import("./index.js");
    const dayBed = projectedSleepCycle(
      undefined,
      { ...profile, wake: "14:00", sleep: "06:00" },
      0,
    );
    expect(dayBed.bedtimeMin).toBe(hm("06:00"));
    expect(dayBed.expectedShortfallMin).toBe(75);
    expect(
      projectedSleepCycle(undefined, profile, 0).expectedShortfallMin,
    ).toBe(0);
  });

  it("a flipping schedule earns the anchor-sleep insight", () => {
    const flippy = nightShift({
      pattern: {
        onsetMin: hm("06:00"),
        wakeMin: hm("14:00"),
        nights: 7,
        stable: false,
        spreadMin: 200,
        flipping: true,
      },
    });
    const list = healthInsights(flippy, profile, utc(`${DATE}T16:00:00Z`));
    const anchor = list.find((i) => i.kind === "anchor-sleep");
    expect(anchor).toBeDefined();
    expect(anchor!.body).toContain("06:00–10:00");
  });
});

describe("rhythm-aware insights", () => {
  it("nudges a profile update when the pattern diverges far", () => {
    const list = healthInsights(
      nightShift(),
      profile,
      utc(`${DATE}T16:00:00Z`),
    );
    const nudge = list.find((i) => i.kind === "rhythm");
    expect(nudge).toBeDefined();
    expect(nudge!.body).toContain("Settings");
    // A close pattern stays quiet.
    const close = healthInsights(
      dayPerson(),
      profile,
      utc(`${DATE}T10:00:00Z`),
    );
    expect(close.some((i) => i.kind === "rhythm")).toBe(false);
  });

  it("bedtime insight follows guidance states", () => {
    const upcoming = healthInsights(
      dayPerson(),
      profile,
      utc(`${DATE}T22:00:00Z`),
    );
    expect(upcoming.find((i) => i.kind === "bedtime")?.icon).toBe("moon");
    const sliding = healthInsights(
      dayPerson(),
      profile,
      utc(`2026-06-12T00:30:00Z`),
    );
    expect(sliding.find((i) => i.kind === "bedtime")?.title).toContain(
      "Next bedtime",
    );
    const through = healthInsights(
      dayPerson(),
      profile,
      utc(`2026-06-12T06:00:00Z`),
      "05:30",
    );
    // Rolled forward: the insight now names tonight's regular bedtime.
    expect(through.find((i) => i.kind === "bedtime")?.title).toMatch(
      /^Aim for \d{2}:\d{2} tonight$/,
    );
  });
});
