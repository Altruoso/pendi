import { describe, it, expect } from "vitest";
import type {
  HealthSnapshot,
  OnboardingProfile,
  PlanBlock,
  SleepSessionLike,
} from "@pendi/types";
import {
  applyWorkoutBoosts,
  buildHealthSnapshot,
  computeSleepDebt,
  effectiveWakeMin,
  expandSchedule,
  healthAdjustedBaseline,
  healthInsights,
  napBoosts,
  nightsFromSessions,
  predictEnergy,
  readinessMultiplier,
  shapeBaseline,
  sleepMultiplier,
  sleepNeedMin,
  suppressedBlockIds,
  winddownWindow,
  workoutBoosts,
  SAMPLE_STEP,
  baselineEnergy,
  buildBaseSchedule,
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
// Device-local == UTC keeps the fixtures readable (tzOffsetMin 0).
const TZ = 0;
const utc = (iso: string) => Date.parse(iso);
const at = (curve: number[], clockMin: number) =>
  curve[Math.round(clockMin / SAMPLE_STEP)];

/** A 23:10→06:40 night ending on DATE with realistic stages. */
const goodNight = (): SleepSessionLike => ({
  start: utc("2026-06-10T23:10:00Z"),
  end: utc("2026-06-11T06:40:00Z"),
  source: "watch",
  stages: [
    {
      stage: "light",
      start: utc("2026-06-10T23:10:00Z"),
      end: utc("2026-06-11T02:00:00Z"),
    },
    {
      stage: "deep",
      start: utc("2026-06-11T02:00:00Z"),
      end: utc("2026-06-11T03:30:00Z"),
    },
    {
      stage: "awake",
      start: utc("2026-06-11T03:30:00Z"),
      end: utc("2026-06-11T03:50:00Z"),
    },
    {
      stage: "rem",
      start: utc("2026-06-11T03:50:00Z"),
      end: utc("2026-06-11T06:40:00Z"),
    },
  ],
});

const snapshotFor = (over: Partial<HealthSnapshot> = {}): HealthSnapshot => ({
  capturedAt: utc(`${DATE}T09:00:00Z`),
  tzOffsetMin: TZ,
  nights: [],
  workouts: [],
  naps: [],
  ...over,
});

describe("health snapshot builder", () => {
  it("assigns a cross-midnight session to the day it ends, sums asleep stages", () => {
    const nights = nightsFromSessions([goodNight()], TZ);
    expect(nights).toHaveLength(1);
    expect(nights[0].date).toBe(DATE);
    // light 170 + deep 90 + rem 170 = 430 (awake 20 min excluded)
    expect(nights[0].asleepMin).toBe(430);
  });

  it("never sums phone + watch for the same night — richest source wins", () => {
    const phone: SleepSessionLike = {
      ...goodNight(),
      source: "phone",
      stages: [], // bare session → end−start = 450
    };
    const nights = nightsFromSessions([goodNight(), phone], TZ);
    expect(nights).toHaveLength(1);
    expect(nights[0].asleepMin).toBe(450); // max(430, 450), not 880
  });

  it("carries the stage breakdown when the device recorded stages", () => {
    const [night] = nightsFromSessions([goodNight()], TZ);
    expect(night.deepMin).toBe(90); // 02:00–03:30
    expect(night.awakeMin).toBe(20); // 03:30–03:50
    expect(
      (night.deepMin ?? 0) + (night.remMin ?? 0) + (night.lightMin ?? 0),
    ).toBe(night.asleepMin);
    // A bare phone session has no breakdown to claim.
    const bare = nightsFromSessions(
      [
        {
          start: utc("2026-06-10T23:00:00Z"),
          end: utc("2026-06-11T07:00:00Z"),
        },
      ],
      TZ,
    );
    expect(bare[0].deepMin).toBeUndefined();
  });

  it("falls back to end−start when a session has no stages", () => {
    const bare: SleepSessionLike = {
      start: utc("2026-06-10T23:00:00Z"),
      end: utc("2026-06-11T07:00:00Z"),
    };
    expect(nightsFromSessions([bare], TZ)[0].asleepMin).toBe(480);
  });

  it("builds lastNight with efficiency and the device wake clock", () => {
    const snap = buildHealthSnapshot(
      { sleepSessions: [goodNight()], age: 30 },
      utc(`${DATE}T09:00:00Z`),
      TZ,
    );
    expect(snap.lastNight?.wakeClock).toBe("06:40");
    expect(snap.lastNight?.asleepMin).toBe(430);
    expect(snap.lastNight?.inBedMin).toBe(450);
    expect(snap.lastNight?.efficiency).toBeCloseTo(430 / 450, 2);
    expect(snap.sleepDebt).toBeDefined();
  });
});

describe("workout history — the activity ledger", () => {
  it("merges logged workouts with the step-derived floor, per local day", () => {
    const now = utc(`${DATE}T18:00:00Z`);
    const dayMs = 86_400_000;
    const snap = buildHealthSnapshot(
      {
        workouts: [
          // yesterday: a logged 40-min run
          {
            start: now - dayMs - 3_600_000,
            end: now - dayMs - 3_600_000 + 40 * 60_000,
            durationSec: 2400,
          },
        ],
        dailySteps: [
          // yesterday: 2 000 steps (→ 20 min) — the run wins (40 > 20)
          { start: now - dayMs - 4 * 3_600_000, value: 2000 },
          // today: no workout, 6 000 steps → 60 min from steps alone
          { start: now - 4 * 3_600_000, value: 6000 },
        ],
      },
      now,
      TZ,
    );
    const hist = snap.workoutHistory ?? [];
    expect(hist).toHaveLength(2);
    expect(hist[0].sessions).toBe(1);
    expect(hist[0].minutes).toBe(40); // max(workout 40, steps 20)
    expect(hist[1].sessions).toBe(0);
    expect(hist[1].minutes).toBe(60); // steps recorded themselves
  });
});

describe("sleep debt", () => {
  const night = (date: string, asleepMin: number) => ({ date, asleepMin });
  const day = (n: number) =>
    new Date(Date.parse(`${DATE}T00:00:00Z`) - n * 86_400_000)
      .toISOString()
      .slice(0, 10);

  it("is undefined with no nights, zero with full nights", () => {
    expect(computeSleepDebt([], 30)).toBeUndefined();
    const full = Array.from({ length: 14 }, (_, i) => night(day(i), 480));
    const debt = computeSleepDebt(full, 30)!;
    expect(debt.hours).toBe(0);
    expect(debt.index).toBe(0);
    expect(debt.trend).toBe("steady");
  });

  it("weights recent shortfall more than old shortfall", () => {
    const recentShort = [
      ...Array.from({ length: 7 }, (_, i) => night(day(i), 360)), // recent −2h
      ...Array.from({ length: 7 }, (_, i) => night(day(i + 7), 480)),
    ];
    const oldShort = [
      ...Array.from({ length: 7 }, (_, i) => night(day(i), 480)),
      ...Array.from({ length: 7 }, (_, i) => night(day(i + 7), 360)), // old −2h
    ];
    const recent = computeSleepDebt(recentShort, 30)!;
    const old = computeSleepDebt(oldShort, 30)!;
    expect(recent.hours).toBeGreaterThan(old.hours);
    expect(recent.trend).toBe("worsening");
    expect(old.trend).toBe("improving");
  });

  it("age bands the need", () => {
    expect(sleepNeedMin(16)).toBe(540);
    expect(sleepNeedMin(30)).toBe(480);
    expect(sleepNeedMin(70)).toBe(450);
  });
});

describe("curve shaping (§2b)", () => {
  it("dips right after wake by default and recovers within ~an hour", () => {
    const flat = new Array(48).fill(0.8);
    const shaped = shapeBaseline(flat, profile, DATE);
    expect(at(shaped, 7 * 60)).toBeLessThan(0.8 * 0.7); // deep at wake
    expect(at(shaped, 7 * 60 + 30)).toBeLessThan(at(shaped, 8 * 60 + 30));
    expect(at(shaped, 9 * 60)).toBeGreaterThan(0.78); // mostly recovered
  });

  it("a short night deepens the dip", () => {
    const flat = new Array(48).fill(0.8);
    const short = snapshotFor({
      lastNight: {
        start: utc("2026-06-11T03:00:00Z"),
        end: utc("2026-06-11T07:00:00Z"),
        asleepMin: 230,
        inBedMin: 240,
        efficiency: 0.96,
        wakeClock: "07:00",
      },
    });
    const base = shapeBaseline(flat, profile, DATE);
    const tired = shapeBaseline(flat, profile, DATE, short);
    expect(at(tired, 7 * 60)).toBeLessThan(at(base, 7 * 60));
    expect(at(tired, 8 * 60)).toBeLessThan(at(base, 8 * 60));
  });

  it("ramps down across the melatonin window but spares the evening peak", () => {
    const flat = new Array(48).fill(0.8);
    const shaped = shapeBaseline(flat, profile, DATE);
    expect(at(shaped, 20 * 60)).toBeCloseTo(0.8, 5); // 3h before bed: untouched
    expect(at(shaped, 22 * 60 + 30)).toBeLessThan(at(shaped, 21 * 60));
    expect(at(shaped, 22 * 60 + 30)).toBeGreaterThan(0.8 * 0.5);
    expect(winddownWindow(profile)).toEqual({
      startMin: 21 * 60,
      endMin: 23 * 60,
    });
  });

  it("leaves sleep samples at the rest floor", () => {
    const curve = healthAdjustedBaseline(profile, DATE);
    expect(at(curve, 3 * 60)).toBeCloseTo(0.05, 5);
  });

  it("re-anchors the dip to the device wake, within ±3h sanity", () => {
    const early = snapshotFor({
      lastNight: {
        start: utc("2026-06-10T22:00:00Z"),
        end: utc("2026-06-11T05:30:00Z"),
        asleepMin: 430,
        inBedMin: 450,
        efficiency: 0.95,
        wakeClock: "05:30",
      },
    });
    expect(effectiveWakeMin(profile, DATE, early)).toBe(5 * 60 + 30);
    // The curve is awake (not rest floor) at 06:00 with the early anchor.
    const curve = healthAdjustedBaseline(profile, DATE, { health: early });
    expect(at(curve, 6 * 60)).toBeGreaterThan(0.05);
    // A nap mis-filed as the night (wake 15:00) is rejected.
    const nap = snapshotFor({
      lastNight: { ...early.lastNight!, wakeClock: "15:00" },
    });
    expect(effectiveWakeMin(profile, DATE, nap)).toBeUndefined();
  });

  it("only applies a snapshot on the day it was captured", () => {
    const short = snapshotFor({
      sleepDebt: {
        hours: 8,
        index: 0.8,
        avgNightlyMin: 380,
        lastNightMin: 300,
        trend: "worsening",
      },
    });
    expect(sleepMultiplier(short, profile, DATE)).toBeLessThan(1);
    expect(sleepMultiplier(short, profile, "2026-06-12")).toBe(1);
  });
});

describe("multipliers", () => {
  it("m_sleep stays within [0.80, 1.03]", () => {
    const wrecked = snapshotFor({
      lastNight: {
        start: 0,
        end: 1,
        asleepMin: 240,
        inBedMin: 300,
        efficiency: 0.8,
        wakeClock: "07:00",
      },
      sleepDebt: {
        hours: 12,
        index: 1,
        avgNightlyMin: 300,
        lastNightMin: 240,
        trend: "worsening",
      },
    });
    // 1 − 0.12·1 − 0.08·(480−240)/480 = 0.84
    expect(sleepMultiplier(wrecked, profile, DATE)).toBeCloseTo(0.84, 5);
    const sleepless = snapshotFor({
      sleepDebt: {
        hours: 14,
        index: 1,
        avgNightlyMin: 200,
        lastNightMin: 0,
        trend: "worsening",
      },
    });
    expect(sleepMultiplier(sleepless, profile, DATE)).toBe(0.8); // the floor
    const rested = snapshotFor({
      lastNight: {
        start: 0,
        end: 1,
        asleepMin: 500,
        inBedMin: 520,
        efficiency: 0.96,
        wakeClock: "07:00",
      },
      sleepDebt: {
        hours: 0,
        index: 0,
        avgNightlyMin: 495,
        lastNightMin: 500,
        trend: "steady",
      },
    });
    expect(sleepMultiplier(rested, profile, DATE)).toBe(1.03);
  });

  it("m_sleep scores against the user's real need, not a flat 480", () => {
    const wrecked = snapshotFor({
      lastNight: {
        start: 0,
        end: 1,
        asleepMin: 240,
        inBedMin: 300,
        efficiency: 0.8,
        wakeClock: "07:00",
      },
      sleepDebt: {
        hours: 12,
        index: 1,
        avgNightlyMin: 300,
        lastNightMin: 240,
        trend: "worsening",
      },
    });
    // age 30 → need 480 → shortfall 0.5 → 1 − 0.12 − 0.08·0.5 = 0.84
    const base = sleepMultiplier(wrecked, profile, DATE);
    expect(base).toBeCloseTo(0.84, 5);
    // A higher quota need (600) means a bigger shortfall → a lower multiplier;
    // the old flat-480 default would have ignored this entirely.
    expect(
      sleepMultiplier(
        wrecked,
        { ...profile, quotas: { sleepMin: 600, weekAnchor: "MO" } },
        DATE,
      ),
    ).toBeLessThan(base);
    // An explicit needMin override still wins (caller-supplied), back-compat.
    expect(
      sleepMultiplier(
        wrecked,
        { ...profile, quotas: { sleepMin: 600, weekAnchor: "MO" } },
        DATE,
        480,
      ),
    ).toBeCloseTo(base, 5);
  });

  it("readiness: ×0.95 for one strained signal, ×0.92 for both", () => {
    const base = { restingHrBaseline: 55, hrvBaselineMs: 60 };
    const ok = snapshotFor({
      readiness: { ...base, restingHr: 56, hrvMs: 58 },
    });
    const hr = snapshotFor({
      readiness: { ...base, restingHr: 60, hrvMs: 58 },
    });
    const both = snapshotFor({
      readiness: { ...base, restingHr: 60, hrvMs: 40 },
    });
    expect(readinessMultiplier(ok, DATE)).toBe(1);
    expect(readinessMultiplier(hr, DATE)).toBe(0.95);
    expect(readinessMultiplier(both, DATE)).toBe(0.92);
  });
});

describe("workout boosts", () => {
  const run = (endClock: string, kcal: number, durMin = 40) => ({
    start: utc(`${DATE}T00:00:00Z`) + (parseHM(endClock) - durMin) * 60_000,
    end: utc(`${DATE}T00:00:00Z`) + parseHM(endClock) * 60_000,
    activityType: "running",
    durationSec: durMin * 60,
    kcal,
  });
  const parseHM = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };

  it("boosts after the workout ends and decays", () => {
    const snap = snapshotFor({ workouts: [run("08:00", 280)] }); // 7 kcal/min
    const boosts = workoutBoosts(snap, profile, DATE);
    expect(boosts).toEqual([{ startMin: 480, delta: 0.1 }]);
    const flat = new Array(48).fill(0.5);
    const boosted = applyWorkoutBoosts(flat, boosts);
    expect(at(boosted, 8 * 60)).toBeCloseTo(0.6, 2);
    expect(at(boosted, 9 * 60)).toBeGreaterThan(0.5);
    expect(at(boosted, 9 * 60)).toBeLessThan(at(boosted, 8 * 60));
    expect(at(boosted, 7 * 60)).toBe(0.5); // nothing before it
  });

  it("no boost within 90 min of habitual sleep; long-vigorous halves", () => {
    const late = snapshotFor({ workouts: [run("22:00", 280)] });
    expect(workoutBoosts(late, profile, DATE)).toEqual([]);
    const grind = snapshotFor({ workouts: [run("10:00", 900, 90)] }); // 10 kcal/min × 90min
    expect(workoutBoosts(grind, profile, DATE)).toEqual([
      { startMin: 600, delta: 0.06 },
    ]);
  });

  it("suppresses a planned movement block the workout already covers", () => {
    const block: PlanBlock = {
      id: "b1",
      uid: "goal-cardio",
      recurring: true,
      title: "Cardio",
      start: `${DATE}T07:30:00`,
      end: `${DATE}T08:00:00`,
      kind: "movement",
      energy: "medium",
      recommendation: "",
      activityType: "movement",
      energyRequirement: 0.5,
      expectedEnergyDelta: 0.1,
      value: 0.5,
    };
    const snap = snapshotFor({ workouts: [run("08:00", 280)] });
    expect(suppressedBlockIds([block], snap, DATE)).toEqual(new Set(["b1"]));
    // The combined curve doesn't double-count: equal to workout-only kernel.
    const withBoth = predictEnergy(profile, DATE, [block], { health: snap });
    const workoutOnly = predictEnergy(profile, DATE, [], { health: snap });
    const i = Math.round((8 * 60 + 30) / SAMPLE_STEP);
    expect(withBoth[i].value).toBeCloseTo(workoutOnly[i].value, 5);
  });
});

describe("naps", () => {
  const napSession = (startIso: string, min: number): SleepSessionLike => ({
    start: utc(startIso),
    end: utc(startIso) + min * 60_000,
    source: "watch",
    stages: [],
  });

  it("detects a daytime nap as separate from the main night", () => {
    const snap = buildHealthSnapshot(
      {
        sleepSessions: [goodNight(), napSession(`${DATE}T13:30:00Z`, 22)],
        age: 30,
      },
      utc(`${DATE}T16:00:00Z`),
      TZ,
    );
    expect(snap.lastNight?.asleepMin).toBe(430); // main night untouched
    expect(snap.naps).toHaveLength(1);
    expect(snap.naps[0].asleepMin).toBe(22);
  });

  it("boosts the curve after the nap; late naps get no boost", () => {
    const napped = snapshotFor({
      naps: [
        {
          start: utc(`${DATE}T13:30:00Z`),
          end: utc(`${DATE}T13:50:00Z`),
          asleepMin: 20,
        },
      ],
    });
    const boosts = napBoosts(napped, profile, DATE);
    expect(boosts).toHaveLength(1);
    expect(boosts[0].delta).toBeCloseTo(0.105, 3);
    const flat = new Array(48).fill(0.5);
    const lifted = applyWorkoutBoosts(flat, boosts);
    expect(at(lifted, 14 * 60)).toBeGreaterThan(0.5);
    expect(at(lifted, 13 * 60)).toBe(0.5);

    const late = snapshotFor({
      naps: [
        {
          start: utc(`${DATE}T20:00:00Z`),
          end: utc(`${DATE}T20:20:00Z`),
          asleepMin: 20,
        },
      ],
    });
    expect(napBoosts(late, profile, DATE)).toEqual([]); // within 4h of bed
  });

  it("long naps halve the boost (inertia tax)", () => {
    const long = snapshotFor({
      naps: [
        {
          start: utc(`${DATE}T13:00:00Z`),
          end: utc(`${DATE}T14:10:00Z`),
          asleepMin: 70,
        },
      ],
    });
    expect(napBoosts(long, profile, DATE)[0].delta).toBeCloseTo(0.06, 3);
  });

  it("a nap pays half its minutes against today's shortfall", () => {
    const base = {
      lastNight: {
        start: 0,
        end: 1,
        asleepMin: 360,
        inBedMin: 400,
        efficiency: 0.9,
        wakeClock: "07:00",
      },
      sleepDebt: {
        hours: 4,
        index: 0.4,
        avgNightlyMin: 420,
        lastNightMin: 360,
        trend: "steady" as const,
      },
    };
    const without = sleepMultiplier(snapshotFor(base), profile, DATE);
    const withNap = sleepMultiplier(
      snapshotFor({
        ...base,
        naps: [{ start: 0, end: 1, asleepMin: 40 }],
      }),
      profile,
      DATE,
    );
    expect(withNap).toBeGreaterThan(without);
  });

  it("places a Power nap block in the lowest-energy free gap when debt is high", () => {
    const debty = snapshotFor({
      sleepDebt: {
        hours: 6,
        index: 0.6,
        avgNightlyMin: 390,
        lastNightMin: 380,
        trend: "worsening",
      },
    });
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      { health: debty },
    );
    const nap = plan.blocks.find((b) => b.uid === "nap");
    expect(nap).toBeDefined();
    expect(nap!.title).toBe("Power nap");
    const startMin =
      Number(nap!.start.slice(11, 13)) * 60 + Number(nap!.start.slice(14, 16));
    expect(startMin).toBeGreaterThanOrEqual(11 * 60); // wake 07:00 + 4h
    expect(startMin).toBeLessThanOrEqual(880); // ends by 15:00
    // No overlap with any other block.
    for (const b of plan.blocks) {
      if (b.uid === "nap") continue;
      expect(nap!.start >= b.end || nap!.end <= b.start).toBe(true);
    }
  });

  it("skips the nap block when one was already taken, debt is low, or it's dismissed", () => {
    const sched = buildBaseSchedule(profile);
    const debt = {
      hours: 6,
      index: 0.6,
      avgNightlyMin: 390,
      lastNightMin: 380,
      trend: "worsening" as const,
    };
    const napped = expandSchedule(sched, profile, DATE, undefined, [], {
      health: snapshotFor({
        sleepDebt: debt,
        naps: [{ start: 1, end: 2, asleepMin: 20 }],
      }),
    });
    expect(napped.blocks.find((b) => b.uid === "nap")).toBeUndefined();

    const rested = expandSchedule(sched, profile, DATE, undefined, [], {
      health: snapshotFor({ sleepDebt: { ...debt, index: 0.2 } }),
    });
    expect(rested.blocks.find((b) => b.uid === "nap")).toBeUndefined();

    const dismissed = expandSchedule(
      sched,
      profile,
      DATE,
      undefined,
      [
        {
          id: `${DATE}:nap`,
          date: DATE,
          uid: "nap",
          op: "exclude",
          source: "user",
          createdAt: "2026-06-11T10:00:00Z",
        },
      ],
      { health: snapshotFor({ sleepDebt: debt }) },
    );
    expect(dismissed.blocks.find((b) => b.uid === "nap")).toBeUndefined();
  });

  it("nap insight stays quiet once a nap is logged", () => {
    const debt = {
      hours: 6,
      index: 0.6,
      avgNightlyMin: 390,
      lastNightMin: 380,
      trend: "steady" as const,
    };
    const before = healthInsights(
      snapshotFor({ sleepDebt: debt }),
      profile,
      utc(`${DATE}T13:30:00Z`),
    );
    expect(before.some((i) => i.kind === "nap")).toBe(true);
    const after = healthInsights(
      snapshotFor({
        sleepDebt: debt,
        naps: [{ start: 1, end: 2, asleepMin: 20 }],
      }),
      profile,
      utc(`${DATE}T13:30:00Z`),
    );
    expect(after.some((i) => i.kind === "nap")).toBe(false);
  });
});

describe("pipeline", () => {
  it("keeps the curve in [0,1] with everything stacked", () => {
    const snap = snapshotFor({
      lastNight: {
        start: utc("2026-06-11T01:00:00Z"),
        end: utc("2026-06-11T06:00:00Z"),
        asleepMin: 290,
        inBedMin: 300,
        efficiency: 0.96,
        wakeClock: "06:00",
      },
      sleepDebt: {
        hours: 6,
        index: 0.6,
        avgNightlyMin: 400,
        lastNightMin: 290,
        trend: "worsening",
      },
      workouts: [
        {
          start: utc(`${DATE}T07:00:00Z`),
          end: utc(`${DATE}T08:00:00Z`),
          activityType: "running",
          durationSec: 3600,
          kcal: 600,
        },
      ],
      readiness: {
        restingHr: 62,
        restingHrBaseline: 55,
        hrvMs: 40,
        hrvBaselineMs: 60,
      },
    });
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
    for (const p of plan.energyCurve) {
      expect(p.value).toBeGreaterThanOrEqual(0);
      expect(p.value).toBeLessThanOrEqual(1);
    }
    // And it differs from the no-health plan.
    const plain = expandSchedule(buildBaseSchedule(profile), profile, DATE);
    expect(plan.energyCurve.map((p) => p.value)).not.toEqual(
      plain.energyCurve.map((p) => p.value),
    );
  });

  it("baselineEnergy is unchanged for callers without health", () => {
    const curve = baselineEnergy(profile, DATE);
    expect(curve).toHaveLength(48);
    expect(Math.max(...curve)).toBeLessThanOrEqual(1);
    expect(Math.min(...curve)).toBeGreaterThanOrEqual(0);
  });
});

describe("insights", () => {
  const fullSnap = () =>
    buildHealthSnapshot(
      {
        sleepSessions: [goodNight()],
        workouts: [
          {
            start: utc(`${DATE}T07:30:00Z`),
            end: utc(`${DATE}T08:10:00Z`),
            activityType: "running",
            durationSec: 2400,
            calories: 300,
          },
        ],
        age: 30,
      },
      utc(`${DATE}T09:00:00Z`),
      TZ,
    );

  it("leads with the sleep-debt summary and caps at three", () => {
    const list = healthInsights(fullSnap(), profile, utc(`${DATE}T09:00:00Z`));
    expect(list.length).toBeLessThanOrEqual(3);
    expect(list[0].kind).toBe("sleep-debt");
  });

  it("gates by time of day", () => {
    const snap = fullSnap();
    const morning = healthInsights(snap, profile, utc(`${DATE}T08:30:00Z`));
    expect(morning.some((i) => i.kind === "workout-boost")).toBe(true);
    const evening = healthInsights(snap, profile, utc(`${DATE}T21:15:00Z`));
    expect(evening.some((i) => i.kind === "bedtime")).toBe(true);
    expect(evening.some((i) => i.kind === "workout-boost")).toBe(false);
    const midday = healthInsights(snap, profile, utc(`${DATE}T14:00:00Z`));
    expect(midday.some((i) => i.kind === "bedtime")).toBe(false);
  });

  it("suggests a nap only with real debt, early afternoon, far from bed", () => {
    const debty: HealthSnapshot = {
      ...fullSnap(),
      workouts: [],
      sleepDebt: {
        hours: 6,
        index: 0.6,
        avgNightlyMin: 390,
        lastNightMin: 380,
        trend: "steady",
      },
    };
    const at1330 = healthInsights(debty, profile, utc(`${DATE}T13:30:00Z`));
    expect(at1330.some((i) => i.kind === "nap")).toBe(true);
    const at1600 = healthInsights(debty, profile, utc(`${DATE}T16:00:00Z`));
    expect(at1600.some((i) => i.kind === "nap")).toBe(false);
  });
});
