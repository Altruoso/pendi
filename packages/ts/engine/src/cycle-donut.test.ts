import { describe, expect, it } from "vitest";
import type { DayBalance, OnboardingProfile, QuotaReport } from "@pendi/types";
import { cycleDonutModel } from "./cycle-donut.js";

const profile = (over: Partial<OnboardingProfile> = {}): OnboardingProfile =>
  ({ age: 30, ...over }) as OnboardingProfile;

const balance = (over: Partial<DayBalance> = {}): DayBalance =>
  ({
    sleepMin: 450,
    obligatedMin: 480,
    personalMin: 180,
    freeMin: 180,
    connectionMin: 60,
    leisureMin: 90,
    movementMin: 30,
    focusMin: 480,
    ...over,
  }) as DayBalance;

const quota = (
  over: Partial<Record<"youTime" | "social", QuotaReport["youTime"]>> = {},
): QuotaReport =>
  ({
    sleep: { plannedMin: 450, targetMin: 480, state: "under" },
    youTime: { plannedMin: 180, targetMin: 210, state: "ok", ...over.youTime },
    social: { plannedMin: 60, targetMin: 60, state: "ok", ...over.social },
  }) as QuotaReport;

describe("cycleDonutModel — segments", () => {
  it("returns the six segments and matching ideal ring, plus three lenses", () => {
    const m = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile(),
    });
    expect(m.segments.map((s) => s.label)).toEqual([
      "Sleep",
      "Obligations",
      "Projects",
      "You time",
      "Social",
      "Breaks & easing",
    ]);
    // No project time -> a zero slice the renderer filters out entirely.
    expect(m.segments.find((s) => s.label === "Projects")!.minutes).toBe(0);
    expect(m.ideal).toHaveLength(6);
    expect(m.lenses).toHaveLength(3);
    // The 24h split sums to exactly a day.
    expect(m.segments.reduce((n, s) => n + s.minutes, 0)).toBe(1440);
  });

  it("project minutes carve their own slice OUT of the obligated share", () => {
    const m = cycleDonutModel({
      balance: { ...balance(), projectMin: 60 },
      quota: quota(),
      profile: profile(),
    });
    const projects = m.segments.find((s) => s.label === "Projects")!;
    const obligations = m.segments.find((s) => s.label === "Obligations")!;
    expect(projects.minutes).toBe(60);
    expect(obligations.minutes + projects.minutes).toBe(balance().obligatedMin);
    expect(m.segments.reduce((n, s) => n + s.minutes, 0)).toBe(1440);
  });

  it("measured sleep overrides the planned figure and flows into the waking day", () => {
    const planned = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile(),
    });
    const measured = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile(),
      measuredSleepMin: 360, // 90 min less than planned 450
    });
    const sleepOf = (m: typeof planned) =>
      m.segments.find((s) => s.label === "Sleep")!.minutes;
    expect(sleepOf(measured)).toBe(360);
    expect(sleepOf(planned)).toBe(450);
    // Still a full day after the override.
    expect(measured.segments.reduce((n, s) => n + s.minutes, 0)).toBe(1440);
  });

  it("logged actuals win for you-time and social", () => {
    const m = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile(),
      actuals: { youTimeMin: 300, socialMin: 120 },
    });
    expect(m.segments.find((s) => s.label === "You time")!.minutes).toBe(300);
    expect(m.segments.find((s) => s.label === "Social")!.minutes).toBe(120);
  });
});

describe("cycleDonutModel — ideal ring + needs", () => {
  it("the ideal ring uses the profile's targets (canonical when set)", () => {
    const m = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile({
        quotas: { sleepMin: 510, socialMin: 90 },
      } as Partial<OnboardingProfile>),
    });
    expect(m.ideal.find((s) => s.label === "Sleep")!.minutes).toBe(510);
    expect(m.ideal.find((s) => s.label === "Social")!.minutes).toBe(90);
  });

  it("omits the Social need row when the user set social to 0 by choice", () => {
    const on = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile(),
    });
    expect(on.needRows.some((r) => r.label === "Social")).toBe(true);

    const off = cycleDonutModel({
      balance: balance(),
      quota: quota(),
      profile: profile({
        quotas: { socialMin: 0 },
      } as Partial<OnboardingProfile>),
    });
    expect(off.needRows.some((r) => r.label === "Social")).toBe(false);
  });

  it("surfaces a loaded-obligations ceiling row only when obligated.loaded", () => {
    const q = quota();
    (q as QuotaReport).obligated = {
      plannedMin: 480,
      maxMin: 540,
      state: "ok",
      loaded: true,
    };
    const m = cycleDonutModel({
      balance: balance(),
      quota: q,
      profile: profile(),
    });
    const row = m.needRows.find((r) => r.label === "Obligations");
    expect(row?.ceilingMode).toBe(true);
    expect(row?.ceil).toBe(540);
  });
});
