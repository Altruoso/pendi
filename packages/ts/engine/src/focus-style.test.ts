/**
 * Attention-style dials (docs/ATTENTION_STYLE.md) — engine effects.
 *
 * THE ONE INVARIANT ABOVE ALL: an absent `focusStyle` (or an empty `{}`)
 * reproduces today's engine output EXACTLY, byte for byte. The guard test
 * below was written and snapshotted against the pre-dial engine and must
 * stay green forever.
 */
import { describe, it, expect } from "vitest";
import type {
  Commitment,
  DayOverride,
  FocusStyle,
  Goal,
  OnboardingProfile,
  PlanBlock,
} from "@pendi/types";
import {
  baselineEnergy,
  buildBaseSchedule,
  eventBudget,
  expandSchedule,
  focusWindowBoosts,
  generateDayPlan,
  healthAdjustedBaseline,
  resolveDayConflicts,
  activationCostOf,
  goalCoverage,
  warmUpMinutesFor,
  wrapUpMinutesFor,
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

const goal = (over: Partial<Goal> & Pick<Goal, "label">): Goal => ({
  category: "other",
  cadencePerWeek: 7,
  durationMin: 45,
  preferredWindow: "anytime",
  commuteMin: 0,
  ...over,
});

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
  goals: [
    goal({ label: "piano", category: "practice", durationMin: 45 }),
    goal({ label: "game", category: "play", durationMin: 30 }),
    goal({ label: "draw", category: "create", durationMin: 30 }),
    goal({ label: "read", category: "read", durationMin: 30 }),
  ],
  location: { label: "Berlin" },
  essentials: {},
  quotas: { weekAnchor: "MO", sleepMin: 480, youTimeMin: 180, socialMin: 60 },
};

const withStyle = (focusStyle?: FocusStyle): OnboardingProfile => ({
  ...profile,
  ...(focusStyle ? { focusStyle } : {}),
});

const DATES = ["2026-06-09", "2026-06-13"]; // a Tuesday (workday) + a Saturday

describe("THE GUARD: absent focusStyle is byte-identical to today", () => {
  it("focusStyle undefined vs {} produce deeply identical plans", () => {
    for (const date of DATES) {
      const bare = generateDayPlan(profile, date, undefined, {
        releases: [
          {
            provider: "anilist",
            externalId: "1",
            kind: "anime",
            title: "Frieren",
            label: "Ep 5",
            releaseAt: `${date}T12:00:00Z`,
          },
        ],
      });
      const empty = generateDayPlan(withStyle({}), date, undefined, {
        releases: [
          {
            provider: "anilist",
            externalId: "1",
            kind: "anime",
            title: "Frieren",
            label: "Ep 5",
            releaseAt: `${date}T12:00:00Z`,
          },
        ],
      });
      expect(JSON.stringify(empty)).toBe(JSON.stringify(bare));
    }
  });

  // The snapshot pins the no-dial baseline. It moves ONLY on intentional,
  // universal engine changes (regenerate with -u and say why in the commit);
  // the hard invariant is the undefined ≡ {} equality above.
  it("matches the pre-change snapshot of the engine's output", () => {
    for (const date of DATES) {
      const plan = generateDayPlan(profile, date);
      expect(JSON.stringify(plan)).toMatchSnapshot(`plan-${date}`);
    }
  });
});

const DATE = DATES[0];
const minutesOf = (iso: string) => {
  const [h, m] = iso.slice(11, 16).split(":").map(Number);
  return h * 60 + m;
};
const idx = (h: number, m = 0) => (h * 60 + m) / 30;

describe("loadShape: the event budget re-cuts the day (§4)", () => {
  const base = eventBudget(profile); // 16 h waking window

  it("shorter-varied → more, shorter blocks (105 min/event, max 11, floor 20)", () => {
    const b = eventBudget(withStyle({ loadShape: "shorter-varied" }));
    expect(b.target).toBe(9); // round(960/105)
    expect(b.max).toBe(11);
    expect(b.minBlockMin).toBe(20);
    expect(b.min).toBe(5);
    expect(b.maxFocus).toBe(base.maxFocus); // capacity, not style
  });

  it("fewer-longer → fewer, longer blocks (200 min/event, max 7, floor 45)", () => {
    const b = eventBudget(withStyle({ loadShape: "fewer-longer" }));
    expect(b.target).toBe(5); // round(960/200)
    expect(b.max).toBe(7);
    expect(b.minBlockMin).toBe(45);
    expect(b.min).toBe(5);
    expect(b.maxFocus).toBe(base.maxFocus);
  });

  it("absent → exactly today's rails", () => {
    expect(base).toEqual({
      target: 7,
      min: 5,
      max: 9,
      maxFocus: 3,
      minBlockMin: 30,
    });
    expect(eventBudget(withStyle({}))).toEqual(base);
  });
});

describe("focusWindow: trapezoid-with-tail energy kernel (§6)", () => {
  const fw = { start: "09:30", durationMin: 240 };
  // d = 240 → ramp R = clamp(60, 20, 45) = 45; τ = clamp(72, 45, 90)/2 = 36.

  it("has the documented shape: ramp, +0.1 hold, exponential tail", () => {
    const k = focusWindowBoosts(fw);
    expect(k[idx(9)]).toBeCloseTo(0, 12); // before the window (tail ≈ 0 by wrap)
    expect(k[idx(10)]).toBeCloseTo((0.1 * 30) / 45, 10); // rising
    expect(k[idx(11)]).toBeCloseTo(0.1, 10); // hold
    expect(k[idx(13, 30)]).toBeCloseTo(0.1, 10); // hold to s+d
    expect(k[idx(14)]).toBeCloseTo(0.1 * Math.exp(-30 / 36), 10); // taper
    expect(k[idx(14)]).toBeGreaterThan(k[idx(15)]); // decaying
    expect(k[idx(15)]).toBeGreaterThan(0);
  });

  it("long windows shrink the amplitude (guard), never below the floor", () => {
    const k360 = focusWindowBoosts({ start: "09:30", durationMin: 360 });
    expect(k360[idx(12)]).toBeCloseTo(0.1 * (1 - 120 / 600), 10); // 0.08
    const k600 = focusWindowBoosts({ start: "09:30", durationMin: 600 });
    expect(k600[idx(12)]).toBeCloseTo(0.1 * 0.6, 10); // floor 0.6
  });

  it("boosts the baseline inside the window and clamps to [0,1]", () => {
    const bare = healthAdjustedBaseline(profile, DATE);
    const boosted = healthAdjustedBaseline(
      withStyle({ focusWindow: fw }),
      DATE,
    );
    const k = focusWindowBoosts(fw);
    for (let i = 0; i < bare.length; i++) {
      expect(boosted[i]).toBeCloseTo(Math.min(1, bare[i] + k[i]), 10);
      expect(boosted[i]).toBeLessThanOrEqual(1);
    }
    expect(boosted[idx(11)]).toBeGreaterThan(bare[idx(11)]); // rises in-window
  });

  it("absent window → the identical curve", () => {
    expect(healthAdjustedBaseline(withStyle({}), DATE)).toEqual(
      healthAdjustedBaseline(profile, DATE),
    );
  });
});

describe("activation 'hard': scaffolds + placement (§1)", () => {
  it("scaffolds are task-specific: have-to work gets one, a chosen hobby never does", () => {
    const plan = generateDayPlan(withStyle({ activation: "hard" }), DATE);
    // The obligated work commitment is the classic wall: scaffolded, with an
    // if-then cued on the block ending nearest before it.
    const work = plan.blocks.find((b) => b.uid.startsWith("commit-"))!;
    expect(work.activationCost).toBeGreaterThanOrEqual(0.7);
    expect(work.activation?.firstStep).toBeTruthy();
    expect(work.activation?.ifThen).toMatch(/^When .+, I will .+/);
    const prev = plan.blocks
      .filter((b) => b !== work && minutesOf(b.end) <= minutesOf(work.start))
      .sort((a, b) => minutesOf(b.end) - minutesOf(a.end))[0];
    expect(prev).toBeTruthy();
    expect(
      work.activation!.ifThen!.startsWith(`When ${prev.title} ends,`),
    ).toBe(true);
    // Warm and em-dash-free.
    expect(work.activation!.firstStep).not.toContain("—");
    expect(work.activation!.ifThen).not.toContain("—");
    // A practice the person CHOSE (their own interest) is not hard to start
    // by default: no patronizing "start small" on someone's passion.
    const piano = plan.blocks.find((b) => b.interest === "piano")!;
    expect(piano.activation).toBeUndefined();
  });

  it("appeal is the per-task override: dread scaffolds a hobby, love unscaffolds anything", () => {
    // The same chosen practice, but the person says this one fights back.
    const dreadProfile = withStyle({ activation: "hard" });
    const dreadGoals = dreadProfile.goals.map((g) =>
      g.label === "piano" ? { ...g, appeal: "dread" as const } : g,
    );
    const plan = generateDayPlan({ ...dreadProfile, goals: dreadGoals }, DATE);
    const piano = plan.blocks.find((b) => b.interest === "piano")!;
    expect(piano.appeal).toBe("dread");
    expect(piano.activation?.ifThen).toBeTruthy();
    // And a loved obligation stops being a wall.
    expect(
      activationCostOf({ kind: "work", activityType: "focus", appeal: "love" }),
    ).toBeLessThan(0.7);
  });

  it("urgency dissolves the wall: a due-now dreaded task activates on its own", () => {
    const dread = { appeal: "dread" as const };
    expect(activationCostOf(dread, 0)).toBeGreaterThanOrEqual(0.7);
    expect(activationCostOf(dread, 1)).toBeLessThan(0.7);
  });

  it("a dreaded commitment is mandatory but hard to enter: appeal rides its block and it scaffolds", () => {
    const p = withStyle({ activation: "hard" });
    const dreaded = {
      ...p,
      commitments: p.commitments.map((c) => ({
        ...c,
        appeal: "dread" as const,
      })),
    };
    const plan = generateDayPlan(dreaded, DATE);
    const work = plan.blocks.find((b) => b.uid.startsWith("commit-"))!;
    expect(work.appeal).toBe("dread");
    expect(work.activation?.ifThen).toBeTruthy();
    // Fast to leave: a dreaded block is never treated as absorbing, so no
    // surfacing cue even with the sticky dial on too.
    const both = generateDayPlan(
      {
        ...dreaded,
        focusStyle: { activation: "hard", disengagement: "sticky" },
      },
      DATE,
    );
    const workBoth = both.blocks.find((b) => b.uid.startsWith("commit-"))!;
    expect(workBoth.recommendation).not.toContain(
      "A good place to pause when you are ready",
    );
  });

  it("declared cadence is honored across day-groups: three daily practices around a 9-5 all land daily", () => {
    // The real-world report that drove this: cadence-7 practices collapsing
    // to weekends because no SINGLE clock time was free all week. Coverage is
    // the user's call: the same practice may sit at different times on
    // different day-groups, and with loadShape shorter-varied a day that
    // can't hold the full length gets a shorter burst, never a silent skip
    // (Lally 2010: automaticity tracks repetition frequency, a short
    // repetition still counts; Cepeda 2006: distributed beats massed).
    const p: OnboardingProfile = {
      ...profile,
      goals: [
        goal({
          label: "cardio",
          category: "exercise",
          cadencePerWeek: 7,
          durationMin: 45,
        }),
        goal({
          label: "piano",
          category: "practice",
          cadencePerWeek: 7,
          durationMin: 45,
        }),
        goal({
          label: "digital art",
          category: "practice",
          cadencePerWeek: 7,
          durationMin: 45,
        }),
      ],
      focusStyle: {
        activation: "hard",
        disengagement: "sticky",
        loadShape: "shorter-varied",
        recharge: "engaged",
        timeSense: "optimistic",
      },
    };
    for (const g of goalCoverage(p)) {
      expect(g.got, `${g.label} covers ${g.got}/${g.want} days`).toBe(7);
    }
    // A workday holds all three (one may be a shorter burst, never < 20 min).
    const thu = generateDayPlan(p, "2026-06-11");
    const practices = thu.blocks.filter((b) => b.uid.startsWith("goal-"));
    expect(new Set(practices.map((b) => b.interest)).size).toBe(3);
    for (const b of practices) {
      expect(minutesOf(b.end) - minutesOf(b.start)).toBeGreaterThanOrEqual(20);
    }
    // The burst fallback is DIAL-GATED: without shorter-varied the engine
    // still splits across day-groups but never shortens a user-set session.
    const noDial = { ...p, focusStyle: undefined };
    const durs = new Set(
      buildBaseSchedule(noDial)
        .filter((b) => b.uid.startsWith("goal-"))
        .map((b) => b.durationMin),
    );
    expect(durs).toEqual(new Set([45]));
  });

  it("hard entry runway: nothing lands butting a dreaded block's start", () => {
    const baseline = baselineEnergy(profile, DATE);
    const mkResolve = (over: Partial<PlanBlock>): PlanBlock => ({
      id: over.uid ?? "x",
      uid: "x",
      recurring: false,
      title: "x",
      start: `${DATE}T12:00:00Z`,
      end: `${DATE}T12:30:00Z`,
      kind: "personal",
      energy: "medium",
      recommendation: "",
      activityType: "other",
      energyRequirement: 0.5,
      expectedEnergyDelta: 0,
      value: 0.5,
      ...over,
    });
    const blocks = [
      mkResolve({
        uid: "commit-class",
        title: "Coaching class",
        start: `${DATE}T18:00:00Z`,
        end: `${DATE}T20:00:00Z`,
        kind: "work",
        activityType: "focus",
        appeal: "dread",
      }),
      mkResolve({
        uid: "goal-read",
        title: "Reading",
        start: `${DATE}T17:30:00Z`,
        end: `${DATE}T18:00:00Z`,
        recurring: true,
        activityType: "leisure",
      }),
    ];
    // Without the dial: the goal may sit flush against the class start.
    const bare = resolveDayConflicts(blocks, profile, DATE, baseline);
    const bareRead = bare.blocks.find((b) => b.uid === "goal-read");
    expect(bareRead?.end.slice(11, 16)).toBe("18:00");
    // With activation hard: the class gets entry runway, so the flush goal
    // relocates clear of the lead-in (ends at or before 17:50).
    const hard = resolveDayConflicts(
      blocks,
      profile,
      DATE,
      baseline,
      new Set(),
      {
        hard: true,
      },
    );
    const read = hard.blocks.find((b) => b.uid === "goal-read");
    if (read) {
      expect(read.end.slice(11, 16) <= "17:50").toBe(true);
    }
  });

  it("meals, rest, wind-down and the gentle start are never scaffolded", () => {
    const plan = generateDayPlan(withStyle({ activation: "hard" }), DATE);
    for (const b of plan.blocks) {
      if (
        b.uid === "gentle-start" ||
        b.uid === "wind-down" ||
        b.kind === "break" ||
        b.activityType === "rest"
      ) {
        expect(b.activation, b.uid).toBeUndefined();
      }
    }
  });

  it("easy or absent → no scaffold anywhere", () => {
    for (const style of [undefined, {}, { activation: "easy" as const }]) {
      const plan = generateDayPlan(withStyle(style), DATE);
      for (const b of plan.blocks) {
        expect(b.activation).toBeUndefined();
        expect(b.activationCost).toBeUndefined();
      }
    }
  });
});

describe("disengagement 'sticky': buffers, honest wind-down, soft cues (§2)", () => {
  const noGoals: OnboardingProfile = { ...profile, goals: [] };

  const mk = (over: Partial<PlanBlock>): PlanBlock => ({
    id: "t",
    uid: "t",
    recurring: true,
    title: "t",
    start: `${DATE}T12:00:00Z`,
    end: `${DATE}T12:30:00Z`,
    kind: "personal",
    energy: "medium",
    recommendation: "",
    activityType: "other",
    energyRequirement: 0.5,
    expectedEnergyDelta: 0,
    value: 0.5,
    ...over,
  });

  it("wind-down honestly chases a late-running high-interest block, with a note", () => {
    const baseline = baselineEnergy(profile, DATE);
    const blocks = [
      mk({
        uid: "wind-down",
        title: "Wind down",
        start: `${DATE}T22:00:00Z`,
        end: `${DATE}T22:45:00Z`,
        activityType: "rest",
      }),
      mk({
        uid: "goal-game",
        title: "Game night",
        start: `${DATE}T21:30:00Z`,
        end: `${DATE}T23:00:00Z`,
        activityType: "leisure",
        category: "play",
        // Absorption is per-task and declared: THIS game is the magnet.
        appeal: "love",
      }),
    ];
    const bare = resolveDayConflicts(blocks, profile, DATE, baseline);
    expect(
      bare.blocks.find((b) => b.uid === "wind-down")!.start.slice(11, 16),
    ).toBe("22:00"); // today: the mobile game moves, wind-down keeps its slot
    const sticky = resolveDayConflicts(
      blocks,
      profile,
      DATE,
      baseline,
      new Set(),
      { sticky: true },
    );
    const wd = sticky.blocks.find((b) => b.uid === "wind-down")!;
    expect(wd.start.slice(11, 16)).toBe("23:00"); // lands after the game
    const game = sticky.blocks.find((b) => b.uid === "goal-game")!;
    expect(game.start.slice(11, 16)).toBe("21:30"); // the game stays put
    expect(sticky.conflictNotes.some((n) => n.includes("Game night"))).toBe(
      true,
    );
    expect(sticky.effectiveSleepMin).toBeGreaterThan(bare.effectiveSleepMin);
    // The same block DREADED never chases: a hated event gets escaped as
    // fast as possible, not overrun (the whole point of per-task appeal).
    const dreadBlocks = blocks.map((b) =>
      b.uid === "goal-game" ? { ...b, appeal: "dread" as const } : b,
    );
    const dreaded = resolveDayConflicts(
      dreadBlocks,
      profile,
      DATE,
      baseline,
      new Set(),
      { sticky: true },
    );
    expect(
      dreaded.blocks.find((b) => b.uid === "wind-down")!.start.slice(11, 16),
    ).toBe("22:00");
  });

  it("a meal never butts against a high-interest evening block (transition buffer)", () => {
    const overrides: DayOverride[] = [
      {
        id: "a1",
        date: DATE,
        uid: "evt-show",
        op: "add",
        patch: {
          title: "Watch the finale",
          startLocal: "19:30",
          durationMin: 60,
          activityType: "leisure",
          appeal: "love",
        },
        source: "user",
        createdAt: "2026-06-08T00:00:00Z",
      },
    ];
    const bare = expandSchedule(
      buildBaseSchedule(noGoals),
      noGoals,
      DATE,
      undefined,
      overrides,
    );
    // Today: meals coexist with chosen leisure — dinner keeps its 20:00 slot.
    expect(
      bare.blocks.find((b) => b.uid === "break-dinner")!.start.slice(11, 16),
    ).toBe("20:00");

    const p: OnboardingProfile = {
      ...noGoals,
      focusStyle: { disengagement: "sticky" },
    };
    const plan = expandSchedule(
      buildBaseSchedule(p),
      p,
      DATE,
      undefined,
      overrides,
    );
    const dinner = plan.blocks.find((b) => b.uid === "break-dinner")!;
    const showEnd = minutesOf(
      plan.blocks.find((b) => b.uid === "evt-show")!.end,
    );
    // Wind-down is within 90 min of the show's end → the wider 25-min buffer.
    expect(minutesOf(dinner.start) - showEnd).toBeGreaterThanOrEqual(25);
  });

  it("prone blocks get one soft surfacing cue naming the next thing", () => {
    const plan = generateDayPlan(withStyle({ disengagement: "sticky" }), DATE);
    const game = plan.blocks.find((b) => b.interest === "game")!;
    const cue = "A good place to pause when you are ready";
    expect(game.recommendation).toContain(cue);
    expect(game.recommendation).toMatch(/, then .+\./); // names the next block
    expect(game.recommendation.split(cue).length - 1).toBe(1); // appended once
    // Non-prone blocks stay untouched.
    const piano = plan.blocks.find((b) => b.interest === "piano")!;
    expect(piano.recommendation).not.toContain(cue);
    // Absent → no cue anywhere (also pinned by THE GUARD).
    const bare = generateDayPlan(profile, DATE);
    for (const b of bare.blocks) {
      expect(b.recommendation).not.toContain(cue);
    }
  });
});

describe("intra-block phases: ease in, focused core, land (§7)", () => {
  it("hard: scaffolded blocks get a warm-up sized by the clamp; chosen practices get none", () => {
    const plan = generateDayPlan(withStyle({ activation: "hard" }), DATE);
    const work = plan.blocks.find((b) => b.uid.startsWith("commit-"))!;
    // The 210-min morning work stretch: 0.15·210 = 31.5 → clamped to 15.
    expect(work.phases?.warmUpMin).toBe(15);
    expect(work.phases?.wrapUpMin).toBeUndefined();
    const piano = plan.blocks.find((b) => b.interest === "piano")!;
    expect(piano.phases).toBeUndefined();
  });

  it("sticky: prone blocks get a wrap-up + ready-to-resume note; the note is warm and dash-free", () => {
    const plan = generateDayPlan(withStyle({ disengagement: "sticky" }), DATE);
    const game = plan.blocks.find((b) => b.interest === "game")!;
    expect(game.phases?.wrapUpMin).toBe(3); // 30 min → floor 3
    expect(game.phases?.wrapUp).toContain("where you stopped");
    expect(game.phases?.wrapUp).not.toContain("—");
    expect(game.phases?.wrapUp).not.toContain("–");
    expect(game.phases?.warmUpMin).toBeUndefined();
    // The pause cue still rides recommendation exactly once.
    expect(
      game.recommendation.split("A good place to pause when you are ready")
        .length - 1,
    ).toBe(1);
  });

  it("the appeal asymmetry: dread eases in and never lands; love lands and never eases in", () => {
    const p = withStyle({ activation: "hard", disengagement: "sticky" });
    const dreaded = {
      ...p,
      commitments: p.commitments.map((c) => ({
        ...c,
        appeal: "dread" as const,
      })),
    };
    const plan = generateDayPlan(dreaded, DATE);
    const work = plan.blocks.find((b) => b.uid.startsWith("commit-"))!;
    expect(work.phases?.warmUpMin).toBeGreaterThanOrEqual(5);
    expect(work.phases?.wrapUpMin).toBeUndefined();
    const game = plan.blocks.find((b) => b.interest === "game")!;
    expect(game.phases?.wrapUpMin).toBeGreaterThanOrEqual(3);
    expect(game.phases?.warmUpMin).toBeUndefined();
  });

  it("anchors are never carved: meals, rest, wind-down, gentle start stay whole spans", () => {
    const plan = generateDayPlan(
      withStyle({ activation: "hard", disengagement: "sticky" }),
      DATE,
    );
    for (const b of plan.blocks) {
      if (
        b.uid === "gentle-start" ||
        b.uid === "wind-down" ||
        b.kind === "break" ||
        b.activityType === "rest"
      ) {
        expect(b.phases, b.uid).toBeUndefined();
      }
    }
  });

  it("absent, empty, and easy dials produce no phases anywhere", () => {
    for (const style of [
      undefined,
      {},
      { activation: "easy" as const, disengagement: "easy" as const },
    ]) {
      const plan = generateDayPlan(
        style ? { ...profile, focusStyle: style } : profile,
        DATE,
      );
      for (const b of plan.blocks) expect(b.phases).toBeUndefined();
    }
  });

  it("clamp math", () => {
    expect(warmUpMinutesFor(30)).toBe(5);
    expect(warmUpMinutesFor(45)).toBe(7);
    expect(warmUpMinutesFor(60)).toBe(9);
    expect(warmUpMinutesFor(480)).toBe(15);
    expect(wrapUpMinutesFor(30)).toBe(3);
    expect(wrapUpMinutesFor(60)).toBe(5);
    expect(wrapUpMinutesFor(480)).toBe(8);
  });
});

describe("recharge 'engaged': mastery minutes satisfy the leisure lens (§3)", () => {
  it("the lens counts practice/create minutes at 0.45, targets untouched", () => {
    // Drop the read goal so the bare day's leisure sits thin (30 min) — the
    // point here is the lens LIFT, so start below the floor.
    const thin = {
      ...profile,
      goals: profile.goals.filter((g) => g.label !== "read"),
    };
    const bare = generateDayPlan(thin, DATE);
    const engaged = generateDayPlan(
      { ...thin, focusStyle: { recharge: "engaged" as const } },
      DATE,
    );
    // Identical blocks — the dial changes what counts, never the placement.
    expect(JSON.stringify(engaged.blocks)).toBe(JSON.stringify(bare.blocks));
    const durOf = (b: PlanBlock) => minutesOf(b.end) - minutesOf(b.start);
    const masteryMin = bare.blocks
      .filter(
        (b) =>
          (b.category === "practice" || b.category === "create") &&
          !(b.natures?.includes("leisure") || b.activityType === "leisure"),
      )
      .reduce((n, b) => n + durOf(b), 0);
    expect(masteryMin).toBe(75); // piano 45 + draw 30
    expect(engaged.quota!.leisure!.plannedMin).toBe(
      bare.quota!.leisure!.plannedMin + Math.round(0.45 * masteryMin),
    );
    // Floors/ceilings and every other budget stay exactly as they were.
    expect(engaged.quota!.leisure!.floorMin).toBe(
      bare.quota!.leisure!.floorMin,
    );
    expect(engaged.quota!.leisure!.ceilMin).toBe(bare.quota!.leisure!.ceilMin);
    expect(engaged.quota!.youTime).toEqual(bare.quota!.youTime);
    expect(engaged.quota!.movement).toEqual(bare.quota!.movement);
    // Never a new deficit: minutes only ever rise, so the dial can lift a
    // lens (here thin → ok) but can never push one down the ladder.
    expect(bare.quota!.leisure!.state).toBe("thin"); // game alone (30 min)
    expect(engaged.quota!.leisure!.state).toBe("ok"); // 30 + 34 mastery ≥ 60
  });

  it("quiet or absent → the lens reads exactly today's minutes", () => {
    const bare = generateDayPlan(profile, DATE);
    const quiet = generateDayPlan(withStyle({ recharge: "quiet" }), DATE);
    expect(quiet.quota!.leisure).toEqual(bare.quota!.leisure);
  });
});

describe("timeSense 'optimistic': wider transition gaps (§5)", () => {
  const two: OnboardingProfile = {
    ...profile,
    commitments: [],
    goals: [
      goal({ label: "alpha", category: "other", durationMin: 40 }),
      goal({ label: "beta", category: "other", durationMin: 40 }),
    ],
  };

  const nearestGap = (sched: ReturnType<typeof buildBaseSchedule>) => {
    const spans = sched.map((b) => {
      const [h, m] = b.startLocal.split(":").map(Number);
      const s = h * 60 + m;
      return { s, e: s + b.durationMin, goal: b.goal };
    });
    let min = Infinity;
    for (const g of spans.filter((x) => x.goal)) {
      for (const o of spans) {
        if (o === g) continue;
        if (o.s >= g.e) min = Math.min(min, o.s - g.e);
        if (g.s >= o.e) min = Math.min(min, g.s - o.e);
      }
    }
    return min;
  };

  it("goals keep at least 20 min of breathing room instead of 10", () => {
    const bareGap = nearestGap(buildBaseSchedule(two));
    const optGap = nearestGap(
      buildBaseSchedule({ ...two, focusStyle: { timeSense: "optimistic" } }),
    );
    expect(bareGap).toBeLessThan(20); // today's GAP = 10 shows up somewhere
    expect(optGap).toBeGreaterThanOrEqual(20);
  });
});

describe("loadShape placement: interleave vs consolidate (§4)", () => {
  const crafted: OnboardingProfile = {
    ...profile,
    commitments: [],
    goals: [
      goal({
        label: "dishes",
        category: "chores",
        durationMin: 40,
        preferredWindow: "midday",
      }),
      goal({
        label: "laundry",
        category: "chores",
        durationMin: 40,
        preferredWindow: "midday",
      }),
    ],
  };

  const choreDistance = (shape?: FocusStyle["loadShape"]) => {
    const sched = buildBaseSchedule({
      ...crafted,
      ...(shape ? { focusStyle: { loadShape: shape } } : {}),
    });
    const starts = sched
      .filter((b) => b.category === "chores")
      .map((b) => {
        const [h, m] = b.startLocal.split(":").map(Number);
        return h * 60 + m;
      })
      .sort((a, b) => a - b);
    expect(starts).toHaveLength(2);
    return starts[1] - starts[0];
  };

  it("same-category goals interleave under shorter-varied, consolidate under fewer-longer", () => {
    const consolidated = choreDistance("fewer-longer");
    const interleaved = choreDistance("shorter-varied");
    // The scorer term flips sign between the two shapes: the same pair of
    // goals sits back-to-back (40 min + the two 10-min pads) when
    // consolidating and pushes apart when interleaving.
    expect(consolidated).toBe(60);
    expect(interleaved).toBeGreaterThan(consolidated);
    // Absent → the neutral placement (no consolidation promise; also pinned
    // by THE GUARD's snapshot).
    expect(choreDistance(undefined)).toBe(105);
  });
});
