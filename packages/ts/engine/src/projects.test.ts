import { describe, it, expect } from "vitest";
import type {
  Commitment,
  DayOverride,
  Goal,
  NatureTag,
  OnboardingProfile,
  Project,
  ProjectMember,
  ProjectStep,
  Pursuit,
} from "@pendi/types";
import { GeneratedDayPlan, PlanBlock } from "@pendi/types";
import {
  applyStepLog,
  baselineEnergy,
  buildBaseSchedule,
  composeFulfillment,
  computeProjectAllocation,
  computeProjectListItem,
  computeProjectSchedule,
  expandSchedule,
  pickTodayProject,
  placeProjectBlocks,
  projectContextFor,
  projectHealthFor,
  projectRemainingMin,
  projectUid,
  pursuitStudyUid,
  sortSteps,
  stepBlocked,
  stepEffortMin,
  stepSafetyMin,
  wouldCreateCycle,
  PROJECT_TUNING,
  pastDue,
  effectiveShelf,
  reconcileProjectBudgets,
  projectCapacityCtx,
  weeklyCapacity,
} from "./index.js";
import { FULFILLMENT_TUNING } from "./catalog.js";

// ── Fixtures ────────────────────────────────────────────────────────────────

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
  amenities: [],
  commitments: [],
  goals: [],
  location: { label: "Berlin" },
  essentials: {},
};

// A Monday.
const DATE = "2026-06-08";

const step = (id: string, over: Partial<ProjectStep> = {}): ProjectStep => ({
  id,
  projectId: "P",
  title: `Step ${id}`,
  order: 0,
  dependsOn: [],
  status: "todo",
  loggedMin: 0,
  createdAt: "2026-06-01T10:00:00Z",
  ...over,
});

const project = (over: Partial<Project> = {}): Project => ({
  id: "P",
  title: "Portfolio site",
  status: "active",
  nature: ["obligation"],
  log: [],
  createdAt: "2026-06-01T10:00:00Z",
  ...over,
});

/** Four independent default steps (te 64 each) in a stable drag order. */
const fourSteps = (): ProjectStep[] => [
  step("a", { order: 0 }),
  step("b", { order: 1 }),
  step("c", { order: 2 }),
  step("d", { order: 3 }),
];

const block = (uid: string, title: string, start = "19:00", end = "19:45") =>
  PlanBlock.parse({
    id: uid,
    uid,
    title,
    start: `${DATE}T${start}:00Z`,
    end: `${DATE}T${end}:00Z`,
  });

const NO_EM_DASH = (s: string) => expect(s).not.toMatch(/—/);

// ── Effort synthesis (PERT + upward-skewed single-estimate defaults) ────────

describe("computeProjectAllocation — member-parallel windows", () => {
  const member = (id: string): ProjectMember =>
    ({
      user: { id, name: id, email: `${id}@x.test` },
      role: id === "owner-1" ? "owner" : "member",
      dailyCapacityMin: 60,
      timeOff: [],
      skills: [],
    }) as unknown as ProjectMember;
  const proj = {
    id: "g1",
    title: "Group",
    status: "active",
    nature: ["obligation"],
    log: [],
    createdAt: "2026-01-01T00:00:00Z",
  } as Project;

  it("two INDEPENDENT steps with different people overlap in time", () => {
    const alloc = computeProjectAllocation(
      proj,
      [
        step("a", { estimateMin: 60, assignee: "owner-1" }),
        step("b", { estimateMin: 60, assignee: "member-1" }),
      ],
      [member("owner-1"), member("member-1")],
      "2026-06-10",
    );
    expect(alloc.windows?.a?.plannedStart).toBe("2026-06-10");
    expect(alloc.windows?.b?.plannedStart).toBe("2026-06-10"); // PARALLEL
    const chained = computeProjectAllocation(
      proj,
      [
        step("a", { estimateMin: 60, assignee: "owner-1" }),
        step("b", { estimateMin: 60, assignee: "member-1", dependsOn: ["a"] }),
      ],
      [member("owner-1"), member("member-1")],
      "2026-06-10",
    );
    expect((chained.windows?.b?.plannedStart ?? "") > "2026-06-10").toBe(true);
  });
});

describe("notBefore (start-no-earlier-than, what dragging a bar writes)", () => {
  const proj = {
    id: "p1",
    title: "Solo",
    status: "active",
    nature: ["obligation"],
    log: [],
    createdAt: "2026-01-01T00:00:00Z",
  } as Project;

  it("the fill waits for the date; the day pick skips a deferred step", () => {
    const steps = [step("a", { estimateMin: 60, notBefore: "2026-06-15" })];
    const sched = computeProjectSchedule(proj, steps, {
      refDate: "2026-06-10",
    });
    expect(sched.steps[0].plannedStart! >= "2026-06-15").toBe(true);
    // Not today's work while deferred; becomes pickable on the date.
    expect(pickTodayProject([proj], { p1: steps }, "2026-06-10")).toBeNull();
    expect(pickTodayProject([proj], { p1: steps }, "2026-06-15")?.step.id).toBe(
      "a",
    );
  });
});

describe("dayBudgets (per-day minute pins from the timeline)", () => {
  const proj = {
    id: "p1",
    title: "Solo",
    status: "active",
    nature: ["obligation"],
    log: [],
    createdAt: "2026-01-01T00:00:00Z",
  } as Project;

  it("a pinned day gets exactly its minutes; zero is a rest day; the rest auto-fills around", () => {
    const steps = [
      step("a", {
        estimateMin: 120,
        dayBudgets: { "2026-06-10": 15, "2026-06-11": 0, "2026-06-12": 45 },
      }),
    ];
    const sched = computeProjectSchedule(proj, steps, {
      refDate: "2026-06-10",
    });
    const sess = new Map(
      sched.steps[0].sessions.map((x) => [x.date, x.minutes]),
    );
    expect(sess.get("2026-06-10")).toBe(15);
    expect(sess.has("2026-06-11")).toBe(false); // explicit rest day
    expect(sess.get("2026-06-12")).toBe(45);
    // The rest of the PERT effort auto-fills after the pinned window,
    // never eating the pins; the sessions sum to the full expected effort.
    const total = sched.steps[0].sessions.reduce((n, x) => n + x.minutes, 0);
    expect(total).toBe(stepEffortMin(steps[0]));
  });

  it("group walk honors pins for the assigned member", () => {
    const members = [
      {
        user: { id: "m1", name: "M", email: "m@x" },
        role: "owner",
        dailyCapacityMin: 60,
        timeOff: [],
        skills: [],
      },
    ] as never;
    const alloc = computeProjectAllocation(
      proj,
      [
        step("a", {
          estimateMin: 90,
          assignee: "m1",
          dayBudgets: { "2026-06-10": 20 },
        }),
      ],
      members,
      "2026-06-10",
    );
    const sess = new Map(
      (alloc.windows?.a?.sessions ?? []).map((x) => [x.date, x.minutes]),
    );
    expect(sess.get("2026-06-10")).toBe(20);
  });
});

describe("breaks (declared pause periods — literally zero minutes)", () => {
  const proj = {
    id: "p1",
    title: "Solo",
    status: "active",
    nature: ["obligation"],
    log: [],
    createdAt: "2026-01-01T00:00:00Z",
  } as Project;

  it("the fill assigns nothing inside a break and resumes right after", () => {
    // 2026-06-10 (Wed) .. 2026-06-12 (Fri) paused; work resumes Saturday.
    const steps = [
      step("a", {
        estimateMin: 120,
        breaks: [{ from: "2026-06-11", to: "2026-06-12" }],
      }),
    ];
    const sched = computeProjectSchedule(proj, steps, {
      refDate: "2026-06-10",
    });
    const dates = sched.steps[0].sessions.map((x) => x.date);
    expect(dates).toContain("2026-06-10");
    expect(dates).not.toContain("2026-06-11");
    expect(dates).not.toContain("2026-06-12");
    expect(dates).toContain("2026-06-13"); // picks right back up
    const total = sched.steps[0].sessions.reduce((n, x) => n + x.minutes, 0);
    expect(total).toBe(stepEffortMin(steps[0])); // nothing lost, only moved
  });

  it("a pin inside a break neither lands nor starves the auto-fill", () => {
    const steps = [
      step("a", {
        estimateMin: 120,
        dayBudgets: { "2026-06-11": 90 },
        breaks: [{ from: "2026-06-11", to: "2026-06-11" }],
      }),
    ];
    const sched = computeProjectSchedule(proj, steps, {
      refDate: "2026-06-10",
    });
    const sess = new Map(
      sched.steps[0].sessions.map((x) => [x.date, x.minutes]),
    );
    expect(sess.has("2026-06-11")).toBe(false); // the break is absolute
    const total = sched.steps[0].sessions.reduce((n, x) => n + x.minutes, 0);
    expect(total).toBe(stepEffortMin(steps[0])); // dead pin reserved nothing
  });

  it("the group walk skips a member's break days for that step", () => {
    const members = [
      {
        user: { id: "m1", name: "M", email: "m@x" },
        role: "owner",
        dailyCapacityMin: 60,
        timeOff: [],
        skills: [],
      },
    ] as never;
    const alloc = computeProjectAllocation(
      proj,
      [
        step("a", {
          estimateMin: 90,
          assignee: "m1",
          breaks: [{ from: "2026-06-10", to: "2026-06-10" }],
        }),
      ],
      members,
      "2026-06-10",
    );
    const dates = (alloc.windows?.a?.sessions ?? []).map((x) => x.date);
    expect(dates).not.toContain("2026-06-10");
    expect(dates).toContain("2026-06-11");
  });

  it("no day block lands on a break day", () => {
    const brokenToday = step("a", {
      breaks: [{ from: DATE, to: DATE }],
    });
    const { blocks: placed } = placeProjectBlocks(
      [],
      profile,
      DATE,
      baselineEnergy(profile, DATE),
      23 * 60,
      [project()],
      { P: [brokenToday] },
    );
    expect(placed).toEqual([]);
  });
});

describe("pastDue / effectiveShelf (auto-archive on deadline, derived)", () => {
  const proj = (over: Partial<Project> = {}): Project =>
    ({
      id: "p1",
      title: "Thesis",
      status: "active",
      nature: ["obligation"],
      log: [],
      createdAt: "2026-01-01T00:00:00Z",
      ...over,
    }) as Project;

  it("due TODAY is still active; the shelf begins the day after", () => {
    expect(pastDue(proj({ targetDate: "2026-06-10" }), "2026-06-10")).toBe(
      false,
    );
    expect(pastDue(proj({ targetDate: "2026-06-10" }), "2026-06-11")).toBe(
      true,
    );
    expect(pastDue(proj({}), "2026-06-11")).toBe(false); // undated never
  });

  it("effectiveShelf: stored status wins; past-due only for active", () => {
    expect(
      effectiveShelf(proj({ targetDate: "2026-06-01" }), "2026-06-10"),
    ).toBe("past-due");
    expect(
      effectiveShelf(
        proj({ status: "shelved", targetDate: "2026-06-01" }),
        "2026-06-10",
      ),
    ).toBe("resting");
    expect(
      effectiveShelf(
        proj({ status: "done", targetDate: "2026-06-01" }),
        "2026-06-10",
      ),
    ).toBe("done");
    expect(effectiveShelf(proj({}), "2026-06-10")).toBe("active");
  });

  it("the engine stops placing sessions for past-due projects", () => {
    const overdue = proj({ id: "over", targetDate: "2026-06-01" });
    const future = proj({ id: "fut", targetDate: "2026-08-01" });
    const steps = {
      over: [step("a", { estimateMin: 60 })],
      fut: [step("b", { estimateMin: 60 })],
    };
    const pick = pickTodayProject([overdue, future], steps, "2026-06-10");
    expect(pick?.project.id).toBe("fut");
    // Everything past due: nothing gets a session.
    expect(pickTodayProject([overdue], steps, "2026-06-10")).toBeNull();
  });
});

describe("pickTodayProject with a workstream predicate (group projects)", () => {
  const proj = {
    id: "g1",
    title: "Group",
    status: "active",
    nature: ["obligation"],
    log: [],
    createdAt: "2026-01-01T00:00:00Z",
  } as Project;

  it("a member's day picks THEIR assigned step; unassigned steps stay with the scheduler", () => {
    const steps = {
      g1: [
        step("a", { estimateMin: 60, assignee: "owner-1" }),
        step("b", { estimateMin: 60, assignee: "member-1" }),
        step("c", { estimateMin: 60 }), // unassigned
      ],
    };
    const mineFor = (uid: string, owner: boolean) => (s: ProjectStep) =>
      s.assignee == null ? owner : s.assignee === uid;
    const memberPick = pickTodayProject(
      [proj],
      steps,
      "2026-06-10",
      mineFor("member-1", false),
    );
    expect(memberPick?.step.id).toBe("b");
    const ownerPick = pickTodayProject(
      [proj],
      steps,
      "2026-06-10",
      mineFor("owner-1", true),
    );
    expect(ownerPick?.step.id).toBe("a");
    // Nothing of mine open -> no session for my day.
    const stranger = pickTodayProject(
      [proj],
      steps,
      "2026-06-10",
      mineFor("nobody", false),
    );
    expect(stranger).toBeNull();
  });

  it("blocking reads the FULL chain: a waiting step holds its place, marked, never startable", () => {
    const steps = {
      g1: [
        step("theirs", { estimateMin: 60, assignee: "owner-1" }),
        step("mine", {
          estimateMin: 60,
          assignee: "member-1",
          dependsOn: ["theirs"],
        }),
      ],
    };
    const pick = pickTodayProject(
      [proj],
      steps,
      "2026-06-10",
      (s) => s.assignee === "member-1",
    );
    // The day still shows WHERE the engagement sits (ideal shape), honestly
    // flagged as waiting on the teammate's unfinished step.
    expect(pick?.step.id).toBe("mine");
    expect(pick?.waiting).toBe(true);
    expect(pick?.blockers).toEqual(["Step theirs"]);
    // Startable work elsewhere always outranks a waiting placeholder.
    const other = { ...proj, id: "g2" } as typeof proj;
    const both = pickTodayProject(
      [proj, other],
      {
        ...steps,
        g2: [step("free", { estimateMin: 30, assignee: "member-1" })],
      },
      "2026-06-10",
      (s) => s.assignee === "member-1",
    );
    expect(both?.project.id).toBe("g2");
    expect(both?.waiting).toBe(false);
  });
});

describe("stepEffortMin / stepSafetyMin", () => {
  it("synthesizes O = 0.85·M and P = 1.5·M around a bare estimate", () => {
    // M = 60 (the default) → te = (51 + 240 + 90) / 6 = 63.5 → 64; SM = 30.
    expect(stepEffortMin(step("a"))).toBe(64);
    expect(stepSafetyMin(step("a"))).toBe(30);
    // M = 100 → te = (85 + 400 + 150) / 6 = 105.83 → 106; SM = 50.
    expect(stepEffortMin(step("a", { estimateMin: 100 }))).toBe(106);
    expect(stepSafetyMin(step("a", { estimateMin: 100 }))).toBe(50);
  });

  it("a dreaded step widens only its SYNTHESIZED risk leg (pooling into the buffer)", () => {
    const base = step("a", { estimateMin: 60 });
    const dread = step("b", { estimateMin: 60, appeal: "dread" });
    expect(stepSafetyMin(dread)).toBeGreaterThan(stepSafetyMin(base));
    // The user's own explicit pessimistic figure is never second-guessed.
    const explicit = step("c", { estimateMin: 60, pessimisticMin: 90 });
    const explicitDread = step("d", {
      estimateMin: 60,
      pessimisticMin: 90,
      appeal: "dread",
    });
    expect(stepSafetyMin(explicitDread)).toBe(stepSafetyMin(explicit));
  });

  it("widens the synthesized P to 1.75·M for an optimistic time sense", () => {
    // te = (51 + 240 + 105) / 6 = 66; SM = 45.
    expect(stepEffortMin(step("a"), true)).toBe(66);
    expect(stepSafetyMin(step("a"), true)).toBe(45);
  });

  it("honors an explicit three-point triple exactly", () => {
    const s = step("a", {
      estimateMin: 60,
      optimisticMin: 30,
      pessimisticMin: 120,
    });
    expect(stepEffortMin(s)).toBe(65); // (30 + 240 + 120) / 6
    expect(stepSafetyMin(s)).toBe(60);
    // Explicit legs also apply under the optimistic flag (no re-synthesis).
    expect(stepEffortMin(s, true)).toBe(65);
  });

  it("normalizes crossed legs so O ≤ M ≤ P (SM never negative)", () => {
    const s = step("a", { estimateMin: 60, pessimisticMin: 40 });
    expect(stepSafetyMin(s)).toBe(0);
    expect(stepEffortMin(s)).toBe(59); // (51 + 240 + 60) / 6 = 58.5 → 59
  });
});

// ── Dependency hygiene ──────────────────────────────────────────────────────

describe("wouldCreateCycle / sortSteps / stepBlocked", () => {
  it("detects a loop before it is written", () => {
    const steps = [step("a"), step("b", { dependsOn: ["a"] })];
    expect(wouldCreateCycle(steps, "a", ["b"])).toBe(true);
    expect(wouldCreateCycle(steps, "a", ["a"])).toBe(true);
    expect(wouldCreateCycle(steps, "a", ["ghost"])).toBe(false);
    expect(wouldCreateCycle(steps, "b", ["a"])).toBe(false);
  });

  it("topo-sorts deterministically: deps first, then order/createdAt/id", () => {
    const steps = [
      step("d", { order: 2, dependsOn: ["b", "c"] }),
      step("b", { order: 1, dependsOn: ["a"] }),
      step("a", { order: 3 }),
      step("c", { order: 0, dependsOn: ["a"] }),
    ];
    expect(sortSteps(steps).map((s) => s.id)).toEqual(["a", "c", "b", "d"]);
    // Stable under input shuffling.
    expect(sortSteps([...steps].reverse()).map((s) => s.id)).toEqual([
      "a",
      "c",
      "b",
      "d",
    ]);
  });

  it("tolerates a cycle by breaking at the lowest-order step (no hang)", () => {
    const steps = [
      step("x", { order: 0, dependsOn: ["y"] }),
      step("y", { order: 1, dependsOn: ["x"] }),
    ];
    expect(sortSteps(steps).map((s) => s.id)).toEqual(["x", "y"]);
  });

  it("derives blocked from unfinished dependencies only", () => {
    const a = step("a");
    const b = step("b", { dependsOn: ["a"] });
    const byId = new Map([
      ["a", a],
      ["b", b],
    ]);
    expect(stepBlocked(b, byId)).toBe(true);
    byId.set("a", { ...a, status: "done" });
    expect(stepBlocked({ ...b }, byId)).toBe(false);
    // A dep id that no longer exists never blocks.
    expect(stepBlocked(step("z", { dependsOn: ["gone"] }), byId)).toBe(false);
  });
});

// ── Progress logging (pure step transform) ──────────────────────────────────

describe("applyStepLog", () => {
  const AT = "2026-06-08T20:00:00Z";

  it("accumulates minutes and marks a todo step in-progress", () => {
    const s = applyStepLog(step("a"), { deltaMin: 30 }, AT);
    expect(s.loggedMin).toBe(30);
    expect(s.status).toBe("in-progress");
  });

  it("clamps logged minutes at zero on negative corrections", () => {
    const s = applyStepLog(step("a", { loggedMin: 10 }), { deltaMin: -45 }, AT);
    expect(s.loggedMin).toBe(0);
  });

  it("done: true completes the step at the given instant", () => {
    const s = applyStepLog(step("a", { loggedMin: 40 }), { done: true }, AT);
    expect(s.status).toBe("done");
    expect(s.completedAt).toBe(AT);
  });

  it("done: false reopens — in-progress with minutes, todo without", () => {
    const done = applyStepLog(step("a", { loggedMin: 40 }), { done: true }, AT);
    const reopened = applyStepLog(done, { done: false }, AT);
    expect(reopened.status).toBe("in-progress");
    expect(reopened.completedAt).toBeUndefined();
    const fresh = applyStepLog(
      step("a", { status: "done", completedAt: AT }),
      { done: false },
      AT,
    );
    expect(fresh.status).toBe("todo");
  });

  it("logging minutes on a done step keeps it done", () => {
    const done = step("a", { status: "done", completedAt: AT, loggedMin: 60 });
    const s = applyStepLog(done, { deltaMin: 15 }, AT);
    expect(s.status).toBe("done");
    expect(s.completedAt).toBe(AT);
    expect(s.loggedMin).toBe(75);
  });
});

// ── Capacity fill ───────────────────────────────────────────────────────────

describe("computeProjectSchedule — capacity fill", () => {
  it("fills serially: budget respected, a finished step hands the day's leftover on", () => {
    const sched = computeProjectSchedule(
      project(),
      [step("a", { order: 0 }), step("b", { order: 1, dependsOn: ["a"] })],
      { refDate: DATE },
    );
    const [a, b] = sched.steps;
    expect(a.sessions).toEqual([
      { date: "2026-06-08", minutes: 60 },
      { date: "2026-06-09", minutes: 4 },
    ]);
    expect(b.sessions).toEqual([
      { date: "2026-06-09", minutes: 56 },
      { date: "2026-06-10", minutes: 8 },
    ]);
    expect(sched.projectedFinish).toBe("2026-06-10");
    expect(sched.totalRemainingMin).toBe(128);
    expect(b.blocked).toBe(true); // a not done yet — derived, not stored
  });

  it("only the project's working days receive sessions", () => {
    const sched = computeProjectSchedule(
      project({ workingDays: ["MO", "WE"] }),
      [step("a", { order: 0 }), step("b", { order: 1 })],
      { refDate: DATE },
    );
    const dates = sched.steps.flatMap((s) => s.sessions.map((x) => x.date));
    expect(new Set(dates)).toEqual(
      new Set(["2026-06-08", "2026-06-10", "2026-06-15"]),
    );
    expect(sched.projectedFinish).toBe("2026-06-15");
  });

  it("skips a sliver under sessionMinMin unless it finishes the step", () => {
    const sched = computeProjectSchedule(
      project({ dailyBudgetMin: 80 }),
      [step("a", { order: 0 }), step("b", { order: 1 })],
      { refDate: DATE },
    );
    const [a, b] = sched.steps;
    // Day 0: a takes 64; the 16-min sliver left is under 25 → b waits.
    expect(a.sessions).toEqual([{ date: "2026-06-08", minutes: 64 }]);
    expect(b.sessions).toEqual([{ date: "2026-06-09", minutes: 64 }]);
  });

  it("caps a step at sessionMaxMin per day; a second step may share the day", () => {
    const sched = computeProjectSchedule(
      project({ dailyBudgetMin: 240 }),
      [
        step("a", { order: 0, estimateMin: 240 }),
        step("b", { order: 1, estimateMin: 240 }),
      ],
      { refDate: DATE },
    );
    const [a, b] = sched.steps;
    expect(a.sessions[0]).toEqual({ date: "2026-06-08", minutes: 90 });
    expect(b.sessions[0]).toEqual({ date: "2026-06-08", minutes: 90 });
    for (const s of sched.steps) {
      for (const sess of s.sessions) {
        expect(sess.minutes).toBeLessThanOrEqual(PROJECT_TUNING.sessionMaxMin);
      }
    }
  });

  it("counts an in-progress step's remaining as te − loggedMin", () => {
    const sched = computeProjectSchedule(
      project(),
      [step("a", { status: "in-progress", loggedMin: 30 })],
      { refDate: DATE },
    );
    expect(sched.steps[0].remainingMin).toBe(34);
    expect(sched.steps[0].sessions).toEqual([
      { date: "2026-06-08", minutes: 34 },
    ]);
    expect(projectRemainingMin([step("a", { loggedMin: 30 })])).toBe(34);
  });
});

// ── CPM float ───────────────────────────────────────────────────────────────

describe("computeProjectSchedule — CPM float & criticality", () => {
  it("a too-tight deadline yields negative float, critical steps, and an honest note", () => {
    const sched = computeProjectSchedule(
      project({ targetDate: "2026-06-09" }),
      [step("a", { order: 0 }), step("b", { order: 1, dependsOn: ["a"] })],
      { refDate: DATE },
    );
    for (const s of sched.steps) {
      expect(s.slackDays!).toBeLessThan(0);
      expect(s.critical).toBe(true);
    }
    expect(sched.health).toBe("behind");
    expect(sched.notes.join(" ")).toMatch(/less scope/);
    for (const n of sched.notes) NO_EM_DASH(n);
  });

  it("a roomy deadline yields positive float; a shorter parallel branch floats more", () => {
    const sched = computeProjectSchedule(
      project({ targetDate: "2026-07-08" }),
      [
        step("a", { order: 0 }),
        step("b", { order: 1, dependsOn: ["a"] }),
        step("z", { order: 2, estimateMin: 30 }),
      ],
      { refDate: DATE },
    );
    const slack = new Map(sched.steps.map((s) => [s.stepId, s.slackDays!]));
    expect(slack.get("a")!).toBeGreaterThan(0);
    expect(slack.get("z")!).toBeGreaterThan(slack.get("a")!);
    expect(sched.steps.every((s) => !s.critical)).toBe(true);
  });

  it("a step's own targetDate caps its late finish", () => {
    const sched = computeProjectSchedule(
      project({ targetDate: "2026-07-08" }),
      [
        step("a", { order: 0 }),
        step("z", { order: 1, estimateMin: 30, targetDate: "2026-06-09" }),
      ],
      { refDate: DATE },
    );
    const slack = new Map(sched.steps.map((s) => [s.stepId, s.slackDays!]));
    expect(slack.get("z")!).toBeLessThan(slack.get("a")!);
    expect(slack.get("z")!).toBeCloseTo(2 - 32 / 60, 1);
  });
});

// ── Pooled buffer ───────────────────────────────────────────────────────────

describe("computeProjectSchedule — buffer clamps", () => {
  it("caps at 0.5·CC on a single-step chain (RSEM oversizes short chains)", () => {
    const sched = computeProjectSchedule(project(), [step("a")], {
      refDate: DATE,
    });
    // √(30²) + 0.15·64 = 39.6 → capped at 32 min → 32/60 days.
    expect(sched.bufferDays).toBe(0.53);
  });

  it("floors at 0.25·CC on a long chain (RSEM undersizes long ones)", () => {
    const steps = Array.from({ length: 25 }, (_, i) =>
      step(`s${String(i).padStart(2, "0")}`, { order: i }),
    );
    const sched = computeProjectSchedule(project(), steps, { refDate: DATE });
    // √(25·30²) + 0.15·1600 = 390 < 400 → floored at 400 min → 400/60 days.
    expect(sched.bufferDays).toBe(6.67);
  });
});

// ── Fever health ────────────────────────────────────────────────────────────

describe("computeProjectSchedule — fever health", () => {
  // Four default steps at 30 min/day: finish 2026-06-17, PB ≈ 3.28 days.
  const p = (targetDate?: string) =>
    computeProjectSchedule(
      project({ dailyBudgetMin: 30, ...(targetDate ? { targetDate } : {}) }),
      fourSteps(),
      { refDate: DATE },
    );

  it("walks every zone boundary of the fever chart", () => {
    expect(p("2026-06-21").health).toBe("ahead"); // slack 4 ≥ 3.28
    expect(p("2026-06-20").health).toBe("on-track"); // BC ≈ 0.09
    expect(p("2026-06-19").health).toBe("at-risk"); // BC ≈ 0.39
    expect(p("2026-06-18").health).toBe("behind"); // BC ≈ 0.70
    expect(p("2026-06-17").health).toBe("behind"); // buffer fully consumed
  });

  it("a projected finish past the target is behind regardless of zones", () => {
    expect(p("2026-06-09").health).toBe("behind");
  });

  it("no target date means nothing to miss: on-track by design, no pressure notes", () => {
    const sched = p(undefined);
    expect(sched.health).toBe("on-track");
    expect(sched.bufferConsumedPct).toBe(0);
    expect(sched.notes).toEqual([]);
  });

  it("all steps done reads done, with the chain fully complete", () => {
    const sched = computeProjectSchedule(
      project({ targetDate: "2026-06-09" }),
      fourSteps().map((s) => ({ ...s, status: "done" as const })),
      { refDate: DATE },
    );
    expect(sched.health).toBe("done");
    expect(sched.chainCompletePct).toBe(1);
    expect(sched.totalRemainingMin).toBe(0);
    expect(sched.projectedFinish).toBeUndefined();
    expect(sched.finishP50).toBeUndefined();
  });

  it("zones are PC-relative: late progress earns leniency a fresh chain lacks", () => {
    // Same remaining work + zero slack; only chain-complete differs.
    const done3 = fourSteps().map((s, i) =>
      i < 3 ? { ...s, status: "done" as const } : s,
    );
    const late = computeProjectSchedule(
      project({ dailyBudgetMin: 30, targetDate: "2026-06-10" }),
      done3,
      { refDate: DATE },
    );
    expect(late.chainCompletePct).toBe(0.75);
    expect(late.health).toBe("at-risk"); // BC = 1 ≤ PC + 1/3
    const fresh = computeProjectSchedule(
      project({ dailyBudgetMin: 30, targetDate: "2026-06-10" }),
      [step("d", { order: 3 })],
      { refDate: DATE },
    );
    expect(fresh.health).toBe("behind"); // BC = 1 > 2/3, no PC to lean on
  });

  it("at-risk speaks gently, and never with an em dash", () => {
    const sched = p("2026-06-19");
    expect(sched.notes.length).toBeGreaterThan(0);
    for (const n of sched.notes) NO_EM_DASH(n);
  });
});

// ── Monte Carlo (seeded, deterministic) ─────────────────────────────────────

describe("computeProjectSchedule — Monte Carlo finish range", () => {
  const steps2 = () => [step("a", { order: 0 }), step("b", { order: 1 })];

  it("is deterministic: identical inputs give identical percentiles", () => {
    const s1 = computeProjectSchedule(project(), steps2(), { refDate: DATE });
    const s2 = computeProjectSchedule(project(), steps2(), { refDate: DATE });
    expect(s1.finishP50).toBe(s2.finishP50);
    expect(s1.finishP85).toBe(s2.finishP85);
    expect(s1.finishP50!).toBeDefined();
  });

  it("P85 never lands before P50 (a safe promise is later than likely)", () => {
    const s = computeProjectSchedule(project(), steps2(), { refDate: DATE });
    expect(s.finishP85! >= s.finishP50!).toBe(true);
  });

  it("adding a step changes the seed (and the range)", () => {
    const s2 = computeProjectSchedule(project(), steps2(), { refDate: DATE });
    const s3 = computeProjectSchedule(
      project(),
      [...steps2(), step("c", { order: 2 })],
      { refDate: DATE },
    );
    expect([s3.finishP50, s3.finishP85]).not.toEqual([
      s2.finishP50,
      s2.finishP85,
    ]);
  });
});

// ── List item ───────────────────────────────────────────────────────────────

describe("computeProjectListItem", () => {
  it("summarizes vitals including the next session", () => {
    const item = computeProjectListItem(project(), [step("a")], {
      refDate: DATE,
    });
    expect(item.stepsTotal).toBe(1);
    expect(item.stepsDone).toBe(0);
    expect(item.remainingMin).toBe(64);
    expect(item.health).toBe("on-track");
    expect(item.projectedFinish).toBe("2026-06-09");
    expect(item.nextSession).toEqual({ date: DATE, minutes: 60 });
  });
});

// ── Today's project (WSJF + EDD + anti-starvation) ──────────────────────────

describe("pickTodayProject", () => {
  const mk = (id: string, over: Partial<Project> = {}): Project =>
    project({ id, title: id, ...over });

  it("WSJF: the nearer deadline wins at equal size", () => {
    const A = mk("A", { targetDate: "2026-06-11" });
    const B = mk("B", { targetDate: "2026-07-08" });
    const steps = { A: [step("a1")], B: [step("b1")] };
    expect(pickTodayProject([B, A], steps, DATE)?.project.id).toBe("A");
  });

  it("WSJF: at the same deadline, the shorter remaining chain wins", () => {
    const A = mk("A", { targetDate: "2026-06-13" });
    const B = mk("B", { targetDate: "2026-06-13" });
    const steps = { A: [step("a1")], B: fourSteps() };
    expect(pickTodayProject([B, A], steps, DATE)?.project.id).toBe("A");
  });

  it("EDD override: a project projected past its date jumps the WSJF queue", () => {
    const C = mk("C", { targetDate: "2026-06-09" }); // 4 steps → finish 06-12
    const D = mk("D", { targetDate: "2026-06-10" }); // 1 step → finish 06-09
    const steps = { C: fourSteps(), D: [step("d1")] };
    expect(pickTodayProject([D, C], steps, DATE)?.project.id).toBe("C");
  });

  it("anti-starvation: the longest-untouched project breaks ties", () => {
    const log = (at: string) => [{ at, deltaMin: 30, source: "user" as const }];
    const E = mk("E", { log: log("2026-06-07T10:00:00Z") });
    const F = mk("F", { log: log("2026-05-29T10:00:00Z") });
    const G = mk("G"); // never touched → most starved
    const steps = { E: [step("e1")], F: [step("f1")], G: [step("g1")] };
    expect(pickTodayProject([E, F], steps, DATE)?.project.id).toBe("F");
    expect(pickTodayProject([E, F, G], steps, DATE)?.project.id).toBe("G");
  });

  it("returns the first unblocked step, least slack first", () => {
    const P = mk("P", { targetDate: "2026-07-08" });
    // z's own near date makes it the tighter chain despite its later order.
    const steps = {
      P: [
        step("a", { order: 0 }),
        step("z", { order: 1, estimateMin: 30, targetDate: "2026-06-09" }),
      ],
    };
    expect(pickTodayProject([P], steps, DATE)?.step.id).toBe("z");
  });

  it("skips done/blocked-only and inactive projects", () => {
    const doneP = mk("X");
    const shelved = mk("Y", { status: "shelved" });
    const steps = {
      X: [step("x1", { status: "done" })],
      Y: [step("y1")],
    };
    expect(pickTodayProject([doneP, shelved], steps, DATE)).toBeNull();
    // A blocked head step is skipped in favor of its unblocked dep.
    const chain = mk("Z");
    const zsteps = {
      Z: [
        step("z2", { order: 0, dependsOn: ["z1"] }),
        step("z1", { order: 1 }),
      ],
    };
    expect(pickTodayProject([chain], zsteps, DATE)?.step.id).toBe("z1");
  });
});

// ── Placing the day's sessions (the ideal timeline mirrored onto the day) ───

describe("placeProjectBlocks", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;
  const place = (
    blocks: PlanBlock[],
    projects: Project[],
    steps: Record<string, ProjectStep[]>,
    excluded?: Set<string>,
    opts?: Parameters<typeof placeProjectBlocks>[8],
  ) =>
    placeProjectBlocks(
      blocks,
      profile,
      DATE,
      curve,
      SLEEP_MIN,
      projects,
      steps,
      excluded,
      opts,
    );

  it("places the day's planned session as a daytime focus block", () => {
    const { blocks: placed, notes } = place([], [project()], {
      P: [step("a")],
    });
    expect(placed).toHaveLength(1);
    const b = placed[0];
    expect(b.uid).toBe(projectUid("P", "a"));
    expect(b.start).toBe(`${DATE}T10:12:00Z`); // wake + 0.2·L
    expect(b.end).toBe(`${DATE}T11:12:00Z`); // the fill's 60-min day-one session
    expect(b.kind).toBe("work");
    expect(b.activityType).toBe("focus");
    expect(b.natures).toEqual(["obligation"]);
    expect(b.energyRequirement).toBe(0.7);
    expect(b.value).toBe(0.8);
    expect(b.title).toBe("Step a");
    expect(b.recommendation).toContain("Portfolio site");
    NO_EM_DASH(b.recommendation);
    expect(notes).toEqual([]);
  });

  it("sweeps past busy time, clear of it by the context-switch buffer", () => {
    const work = block("commit-work-0", "Work", "09:00", "17:00");
    const { blocks: placed } = place([{ ...work, kind: "work" }], [project()], {
      P: [step("a")],
    });
    expect(placed).toHaveLength(1);
    // A LITERAL 17:25, never derived from the constant it is testing. Computed
    // from `contextSwitchGapMin` this passed at any value including 0 — i.e.
    // it passed with the feature reverted, which is no test at all.
    expect(placed[0].start).toBe(`${DATE}T17:25:00Z`);
    // And the constant is what the doc says it is, asserted once, here.
    expect(PROJECT_TUNING.contextSwitchGapMin).toBe(25);
  });

  it("gives up the buffer rather than the session when the day is tight", () => {
    // Free time only just long enough for one minimum session. With the buffer
    // treated as a requirement there would be no slot at all and the step
    // would be dropped; breathing room is a preference, the work is the point.
    // The band runs 10:12 (wake + 20% of the waking day) to 22:45 (the
    // wind-down rim). One block covering all but the last 25 minutes leaves
    // exactly one minimum session — and nothing at all once the buffer is
    // charged, so the buffer has to yield.
    const busy = {
      ...block("commit-day", "All day", "10:12", "22:20"),
      kind: "work" as const,
    };
    const { blocks: placed } = place([busy], [project()], { P: [step("a")] });
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T22:20:00Z`);
  });

  /**
   * The reported complaint, as a test.
   *
   * A drawing project used to land in the first free gap of the day — wedged
   * against the end of a coffee break — while the person's own "Digital art"
   * hour sat empty in the evening, because placement reads every block as an
   * opaque busy interval and cannot see that the two are the same activity.
   * `Project.linkedGoalLabel` is the declared link that makes them relatable.
   */
  describe("a project placed inside the goal it says it is a kind of", () => {
    const artBlock = () =>
      block("goal-digital-art", "Digital art", "20:55", "21:40");

    it("sits inside the goal's block instead of the first free gap", () => {
      const { blocks: placed } = place(
        [artBlock()],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed).toHaveLength(1);
      expect(placed[0].start).toBe(`${DATE}T20:55:00Z`);
      // Named as a child, so the day renders it nested in the art hour rather
      // than as a second block colliding beside it.
      expect(placed[0].parentUid).toBe("goal-digital-art");
    });

    it("matches a second sitting's block, but never a goal that merely starts the same", () => {
      const second = block(
        "goal-digital-art-2",
        "Digital art",
        "20:00",
        "21:00",
      );
      const decoy = block(
        "goal-digital-art-extra",
        "Digital art extra",
        "08:00",
        "09:00",
      );
      const { blocks: placed } = place(
        [decoy, second],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed[0].parentUid).toBe("goal-digital-art-2");
    });

    it("falls back to free time when the goal has no block today", () => {
      const { blocks: placed } = place(
        [],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      // A preference, never a constraint: naming a goal must not be able to
      // cost someone a session.
      expect(placed).toHaveLength(1);
      expect(placed[0].parentUid).toBeUndefined();
    });

    it("falls back when the goal's block is already full", () => {
      const tiny = block("goal-digital-art", "Digital art", "20:55", "21:00");
      const { blocks: placed } = place(
        [tiny],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed).toHaveLength(1);
      expect(placed[0].parentUid).toBeUndefined();
      expect(placed[0].start).not.toBe(`${DATE}T20:55:00Z`);
    });

    it("inherits the host's precision, so a leisure hour keeps its soft edges", () => {
      // WELLBEING_EVIDENCE §4.2: a leisure block is drawn as a window with no
      // clock precisely because a start time alone makes leisure feel like
      // work. A `slot` child nested inside it puts a crisp, clocked box at the
      // window's own start minute and hands back the exact number the
      // treatment exists to withhold.
      const art = {
        ...block("goal-digital-art", "Digital art", "20:55", "21:40"),
        natures: ["personal", "leisure"] as NatureTag[],
      };
      const { blocks: placed } = place(
        [art],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed[0].parentUid).toBe("goal-digital-art");
      expect(placed[0].precision).toBe("window");
    });

    it("keeps its own precision when the host has a clock anyway", () => {
      // Only the container's softness is inherited, never invented: an
      // obligation-tagged host is a `slot`, and the session stays one.
      const art = {
        ...block("goal-digital-art", "Digital art", "20:55", "21:40"),
        natures: ["obligation"] as NatureTag[],
      };
      const { blocks: placed } = place(
        [art],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed[0].parentUid).toBe("goal-digital-art");
      expect(placed[0].precision).toBeUndefined();
    });

    it("does not blame the day for a trim the person chose by linking", () => {
      // A 45-minute art hour capping a longer session is the arrangement
      // working. Firing the shortfall note here would nag every day, forever,
      // about a preference they set.
      const art = block("goal-digital-art", "Digital art", "12:00", "12:45");
      const { blocks: placed, notes } = place(
        [art],
        [project({ linkedGoalLabel: "Digital art", dailyBudgetMin: 120 })],
        { P: [step("a")] },
      );
      expect(placed[0].parentUid).toBe("goal-digital-art");
      expect(notes.join(" ")).not.toContain("trimmed");
    });

    it("will not pull work into the gentle start, even for a linked goal", () => {
      // The band opens at wake + 20% of the waking day (10:12 here). A goal
      // block is a preference, not somewhere the person has said they will be,
      // so hosting must not buy minutes the band protects.
      const early = block("goal-digital-art", "Digital art", "07:30", "09:00");
      const { blocks: placed } = place(
        [early],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed).toHaveLength(1);
      expect(placed[0].start >= `${DATE}T10:12:00Z`).toBe(true);
      expect(placed[0].parentUid).toBeUndefined();
    });

    it("will not place work on the sleep minute", () => {
      const late = block("goal-digital-art", "Digital art", "23:00", "23:55");
      const { blocks: placed } = place(
        [late],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      // Wind-down rim is 22:45; sleep is 23:00.
      for (const b of placed) expect(b.start < `${DATE}T22:45:00Z`).toBe(true);
    });

    it("never claims a goal that merely slugs the same", () => {
      // "Digital art 2" is a real goal label, and slugs to exactly the
      // second-sitting form of "Digital art". Claiming it would relocate work
      // to a goal the person never named.
      const other = block(
        "goal-digital-art-2",
        "Digital art 2",
        "12:00",
        "13:00",
      );
      const { blocks: placed } = place(
        [other],
        [project({ linkedGoalLabel: "Digital art" })],
        { P: [step("a")] },
      );
      expect(placed[0].parentUid).toBeUndefined();
    });

    it("does not host on a label with no sluggable characters", () => {
      // Every such label slugs to "", which would otherwise match the first
      // goal block of any CJK/Cyrillic/Arabic user.
      const jp = block("goal-", "日本語", "12:00", "14:00");
      const { blocks: placed } = place(
        [jp],
        [project({ linkedGoalLabel: "日本語" })],
        { P: [step("a")] },
      );
      expect(placed[0].parentUid).toBeUndefined();
    });

    it("leaves an unlinked project exactly where it was", () => {
      const withArt = place([artBlock()], [project()], { P: [step("a")] });
      const without = place([], [project()], { P: [step("a")] });
      expect(withArt.blocks[0].start).toBe(without.blocks[0].start);
      expect(withArt.blocks[0].parentUid).toBeUndefined();
    });
  });

  it("skips a non-working day", () => {
    const { blocks: placed } = place(
      [],
      [project({ workingDays: ["TU"] })], // DATE is a Monday
      { P: [step("a")] },
    );
    expect(placed).toEqual([]);
  });

  it("reserves time for a BLOCKED step on the day its session lands", () => {
    const steps = [
      step("a", { order: 0 }),
      step("b", { order: 1, dependsOn: ["a"] }),
    ];
    const sched = computeProjectSchedule(project(), steps, { refDate: DATE });
    const bPlan = sched.steps.find((p) => p.stepId === "b")!;
    expect(bPlan.blocked).toBe(true); // waiting in reality today…
    const day = bPlan.sessions[0].date; // …but the ideal timeline holds its day
    const { blocks: placed } = placeProjectBlocks(
      [],
      profile,
      day,
      baselineEnergy(profile, day),
      SLEEP_MIN,
      [project()],
      { P: steps },
      undefined,
      { refDate: DATE },
    );
    expect(placed.some((x) => x.uid === projectUid("P", "b"))).toBe(true);
  });

  it("a past date holds history, never reserved work", () => {
    const { blocks: placed } = placeProjectBlocks(
      [],
      profile,
      "2026-06-05",
      baselineEnergy(profile, "2026-06-05"),
      SLEEP_MIN,
      [project()],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(placed).toEqual([]);
  });

  it("respects an excluded uid (the dismissal override)", () => {
    const { blocks: placed } = place(
      [],
      [project()],
      { P: [step("a")] },
      new Set([projectUid("P", "a")]),
    );
    expect(placed).toEqual([]);
  });

  it("the obligated ceiling is an honest note now, never a gate", () => {
    const capped: OnboardingProfile = {
      ...profile,
      quotas: { obligatedMaxMin: 480, weekAnchor: "MO" },
    };
    const work = {
      ...block("commit-work-0", "Work", "09:00", "17:00"),
      kind: "work" as const,
    };
    const { blocks: placed, notes } = placeProjectBlocks(
      [work],
      capped,
      DATE,
      curve,
      SLEEP_MIN,
      [project()],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1); // the reservation stands
    expect(notes.some((n) => n.includes("obligated work"))).toBe(true);
    notes.forEach(NO_EM_DASH);
  });

  it("never doubles a uid the day already carries", () => {
    const existing = block(projectUid("P", "a"), "Step a", "10:00", "11:00");
    const { blocks: placed } = place([existing], [project()], {
      P: [step("a")],
    });
    expect(placed).toEqual([]);
  });

  it("every project's planned session shares the day, clear of each other", () => {
    const projects = [
      project({ id: "P", title: "One" }),
      project({ id: "Q", title: "Two" }),
    ];
    const steps = {
      P: [step("a")],
      Q: [step("b", { projectId: "Q" })],
    };
    const { blocks: placed } = place([], projects, steps);
    expect(placed.map((b) => b.uid).sort()).toEqual([
      projectUid("P", "a"),
      projectUid("Q", "b"),
    ]);
    const min = (iso: string) => {
      const m = /T(\d{2}):(\d{2})/.exec(iso)!;
      return Number(m[1]) * 60 + Number(m[2]);
    };
    const [x, y] = [...placed].sort((a, b) => min(a.start) - min(b.start));
    expect(min(x.end)).toBeLessThanOrEqual(min(y.start));
  });

  it("a pin drives the block's minutes, past the shared daily budget", () => {
    const { blocks: placed } = place([], [project()], {
      P: [step("a", { estimateMin: 240, dayBudgets: { [DATE]: 120 } })],
    });
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T10:12:00Z`);
    expect(placed[0].end).toBe(`${DATE}T12:12:00Z`); // 120 pinned minutes
  });

  it("a pin is verbatim even past the step's remaining effort", () => {
    // te for a 30-min estimate is ~32 min; the user's declared 120 stands.
    const { blocks: placed } = place([], [project()], {
      P: [step("a", { estimateMin: 30, dayBudgets: { [DATE]: 120 } })],
    });
    expect(placed).toHaveLength(1);
    expect(placed[0].end).toBe(`${DATE}T12:12:00Z`); // 10:12 + 120 min
  });

  it("user-positioned blocks land first, so auto sessions never stack on them", () => {
    // A (dated) sorts before B (undated) — but B was dragged to the exact
    // start of the free window, so A's auto sweep must skip past it.
    const projects = [
      project({ id: "A", title: "Dated", targetDate: "2026-08-01" }),
      project({ id: "B", title: "Undated" }),
    ];
    const steps = {
      A: [step("a", { projectId: "A" })],
      B: [step("b", { projectId: "B" })],
    };
    const patches = new Map([[projectUid("B", "b"), { startLocal: "10:12" }]]);
    const { blocks: placed } = place([], projects, steps, undefined, {
      patches,
    });
    const byUid = new Map(placed.map((b) => [b.uid, b]));
    expect(byUid.get(projectUid("B", "b"))!.start).toBe(`${DATE}T10:12:00Z`);
    // 11:12 + the context-switch buffer: A's sweep skips past B's dragged
    // block and then leaves it breathing room, rather than starting on the
    // minute B ends.
    expect(byUid.get(projectUid("A", "a"))!.start).toBe(`${DATE}T11:37:00Z`);
  });

  it("a past day re-renders the user's recorded hand, never fresh reservations", () => {
    const past = "2026-06-05";
    const uid = projectUid("P", "a");
    const patches = new Map([
      [uid, { startLocal: "09:00", outcome: "success" as const }],
    ]);
    const { blocks: placed } = placeProjectBlocks(
      [],
      profile,
      past,
      baselineEnergy(profile, past),
      SLEEP_MIN,
      [project()],
      { P: [step("a"), step("x")] },
      undefined,
      { refDate: DATE, patches },
    );
    expect(placed.map((b) => b.uid)).toEqual([uid]); // only the touched step
    expect(placed[0].start).toBe(`${past}T09:00:00Z`);
    expect(placed[0].outcome).toBe("success");
  });

  it("a step the group allocation omitted falls back to the fill's dates", () => {
    // Allocation windows cover only step a (e.g. b's skill has no owner);
    // b must still reserve its fill session instead of vanishing.
    const steps = [step("a", { order: 0 }), step("b", { order: 1 })];
    const { blocks: placed } = place(
      [],
      [project({ dailyBudgetMin: 480 })],
      { P: steps },
      undefined,
      {
        allocWindows: {
          P: { a: { plannedStart: DATE, plannedFinish: DATE, sessions: [] } },
        },
      },
    );
    expect(placed.some((b) => b.uid === projectUid("P", "b"))).toBe(true);
  });

  it("a still-blocked step placed TODAY wears the waits-on chip, unpinned too", () => {
    // A generous budget lands a and its dependent b on the same real today;
    // b is blocked in reality (a isn't done), so honesty rides the block.
    const steps = [
      step("a", { order: 0 }),
      step("b", { order: 1, dependsOn: ["a"] }),
    ];
    const { blocks: placed } = place([], [project({ dailyBudgetMin: 480 })], {
      P: steps,
    });
    const b = placed.find((x) => x.uid === projectUid("P", "b"));
    expect(b).toBeDefined();
    expect(b!.blockedBy).toContain("Step a");
  });

  it("override patches: position is exact, legacy minutes apply, a pin outranks them", () => {
    const patches = new Map([
      [projectUid("P", "a"), { startLocal: "20:00", durationMin: 45 }],
    ]);
    const { blocks: legacy } = place(
      [],
      [project()],
      { P: [step("a")] },
      undefined,
      {
        patches,
      },
    );
    expect(legacy[0].start).toBe(`${DATE}T20:00:00Z`);
    expect(legacy[0].end).toBe(`${DATE}T20:45:00Z`);

    const { blocks: pinned } = place(
      [],
      [project()],
      { P: [step("a", { estimateMin: 240, dayBudgets: { [DATE]: 90 } })] },
      undefined,
      { patches },
    );
    expect(pinned[0].start).toBe(`${DATE}T20:00:00Z`); // position: the patch
    expect(pinned[0].end).toBe(`${DATE}T21:30:00Z`); // minutes: the pin (90)
  });

  it("the step's appeal rides its placed block (the dials gate, the task decides)", () => {
    const { blocks: placed } = place([], [project()], {
      P: [step("a", { appeal: "dread" })],
    });
    expect(placed[0].appeal).toBe("dread");
    // A day-level relabel patch outranks the step's standing mark.
    const { blocks: relabeled } = place(
      [],
      [project()],
      { P: [step("a", { appeal: "dread" })] },
      undefined,
      { patches: new Map([[projectUid("P", "a"), { appeal: "love" }]]) },
    );
    expect(relabeled[0].appeal).toBe("love");
  });

  it("only MY steps land on my day (group predicate)", () => {
    const steps = [
      step("a", { order: 0, assignee: "me" }),
      step("b", { order: 1, assignee: "them" }),
    ];
    const { blocks: placed } = place([], [project()], { P: steps }, undefined, {
      mine: (s) => s.assignee === "me",
    });
    expect(placed.map((b) => b.uid)).toEqual([projectUid("P", "a")]);
  });

  it("warns gently past the in-flight soft cap, never forbids", () => {
    const projects = ["P1", "P2", "P3", "P4"].map((id) =>
      project({ id, title: id }),
    );
    const steps = Object.fromEntries(
      projects.map((p) => [p.id, [step(`${p.id}-s`, { projectId: p.id })]]),
    );
    const { blocks: placed, notes } = place([], projects, steps);
    expect(placed.length).toBe(4); // every project's session still lands
    const capNote = notes.find((n) => n.includes("4 projects"));
    expect(capNote).toBeDefined();
    NO_EM_DASH(capNote!);
  });
});

// ── expandSchedule integration ──────────────────────────────────────────────

describe("expandSchedule — project session in the day plan", () => {
  const examPursuit: Pursuit = {
    id: "exam1",
    title: "CAT",
    kind: "milestone",
    nature: ["obligation"],
    progress: { unit: "sessions", current: 0, total: 40 },
    status: "active",
    log: [],
    createdAt: "2026-06-01T10:00:00Z",
    targetDate: "2026-11-29",
    exam: {
      windows: [{ label: "Morning", start: "09:00", end: "12:00" }],
      cadencePerWeek: 7,
      durationMin: 60,
    },
  };

  it("plans a valid day carrying both exam practice and the project session", () => {
    const plan = expandSchedule(
      buildBaseSchedule(profile),
      profile,
      DATE,
      undefined,
      [],
      {
        pursuits: [examPursuit],
        projects: [project()],
        projectSteps: { P: [step("a")] },
      },
    );
    expect(() => GeneratedDayPlan.parse(plan)).not.toThrow();
    const exam = plan.blocks.find((b) => b.uid === pursuitStudyUid("exam1"));
    const proj = plan.blocks.find((b) => b.uid === projectUid("P", "a"));
    expect(exam).toBeDefined();
    expect(proj).toBeDefined();
    // A dated exam keeps strict precedence — the project session lands clear of it.
    const min = (iso: string) => {
      const m = /T(\d{2}):(\d{2})/.exec(iso)!;
      return Number(m[1]) * 60 + Number(m[2]);
    };
    const overlap =
      min(proj!.start) < min(exam!.end) && min(exam!.start) < min(proj!.end);
    expect(overlap).toBe(false);
  });

  it("works with a 9 to 5 too, and honors the exclude override", () => {
    const busyProfile = { ...profile, commitments: [workCommitment] };
    const opts = { projects: [project()], projectSteps: { P: [step("a")] } };
    const plan = expandSchedule(
      buildBaseSchedule(busyProfile),
      busyProfile,
      DATE,
      undefined,
      [],
      opts,
    );
    expect(plan.blocks.some((b) => b.uid === projectUid("P", "a"))).toBe(true);

    const excluded = expandSchedule(
      buildBaseSchedule(busyProfile),
      busyProfile,
      DATE,
      undefined,
      [
        {
          id: "o1",
          date: DATE,
          uid: projectUid("P", "a"),
          op: "exclude",
          source: "user",
          createdAt: "2026-06-08T08:00:00Z",
        } satisfies DayOverride,
      ],
      opts,
    );
    expect(excluded.blocks.some((b) => b.uid.startsWith("project-"))).toBe(
      false,
    );
  });
});

// ── Fulfillment rows ────────────────────────────────────────────────────────

describe("composeFulfillment — project keep & reach rows", () => {
  const planWith = (blocks: PlanBlock[]): GeneratedDayPlan =>
    ({ blocks }) as unknown as GeneratedDayPlan;
  const NO_PROFILE = {} as OnboardingProfile;

  it("keeps a placed project session at keepProject priority", () => {
    const rows = composeFulfillment({
      plan: planWith([block(projectUid("P", "a"), "Draft outline")]),
      profile: NO_PROFILE,
      date: DATE,
    });
    const row = rows.find((r) => r.signal === "project");
    expect(row?.kind).toBe("keep");
    expect(row?.blockUid).toBe(projectUid("P", "a"));
    expect(row?.score).toBe(FULFILLMENT_TUNING.keepProject);
    NO_EM_DASH(row!.reason);
  });

  it("reaches for an at-risk/behind project with a work/focus prefill", () => {
    const behind = project({ targetDate: "2026-06-09" });
    const rows = composeFulfillment({
      plan: planWith([]),
      profile: NO_PROFILE,
      date: DATE,
      projects: [behind],
      projectSteps: { P: fourSteps() },
    });
    const row = rows.find((r) => r.id === "reach-project-P");
    expect(row?.kind).toBe("reach");
    expect(row?.prefill).toEqual({
      title: "A session on Portfolio site",
      kind: "work",
      activityType: "focus",
      // The project's own register rides along. Without it the placed block
      // reads as unstated and picks up a clock time, so a leisure-register
      // project would get one from the surface offering to help.
      natures: ["obligation"],
    });
    expect(row!.score).toBeGreaterThan(FULFILLMENT_TUNING.reachProjectBase);
    NO_EM_DASH(row!.reason);
    // The target date is rendered human-friendly, never as a raw ISO string,
    // and an upcoming target reads as still ahead.
    expect(row!.reason).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(row!.reason).toContain("feels easier");
  });

  it("frames a project past its target as still worth a session today (localized, no ISO date)", () => {
    // Target between the project's start and today → genuinely overdue ("behind").
    const overdue = project({ targetDate: "2026-06-05" }); // DATE is 2026-06-08
    const rows = composeFulfillment({
      plan: planWith([]),
      profile: NO_PROFILE,
      date: DATE,
      projects: [overdue],
      projectSteps: { P: fourSteps() },
    });
    const row = rows.find((r) => r.id === "reach-project-P");
    expect(row?.kind).toBe("reach");
    // Not phrased as if the past date is still coming; no raw ISO date leaks.
    expect(row!.reason).toContain("past its");
    expect(row!.reason).not.toContain("will feel easier");
    expect(row!.reason).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    NO_EM_DASH(row!.reason);
  });

  it("stays quiet for a comfortable project, and when its session is already kept", () => {
    const ahead = project({ targetDate: "2026-09-30" });
    expect(
      composeFulfillment({
        plan: planWith([]),
        profile: NO_PROFILE,
        date: DATE,
        projects: [ahead],
        projectSteps: { P: [step("a")] },
      }).some((r) => r.signal === "project"),
    ).toBe(false);

    const behind = project({ targetDate: "2026-06-09" });
    const rows = composeFulfillment({
      plan: planWith([block(projectUid("P", "a"), "Step a")]),
      profile: NO_PROFILE,
      date: DATE,
      projects: [behind],
      projectSteps: { P: fourSteps() },
    });
    expect(rows.some((r) => r.id === "reach-project-P")).toBe(false);
    expect(rows.some((r) => r.kind === "keep" && r.signal === "project")).toBe(
      true,
    );
  });
});

// ── Group allocation (deterministic MSPSP) ──────────────────────────────────

describe("computeProjectAllocation", () => {
  const member = (
    id: string,
    over: Partial<Omit<ProjectMember, "user">> = {},
  ): ProjectMember => ({
    user: { id, name: id, email: `${id}@example.com` },
    role: "member",
    dailyCapacityMin: 60,
    timeOff: [],
    skills: [],
    status: "member",
    ...over,
  });

  it("reports a skill nobody covers as a gap, never silently scheduling it", () => {
    const alloc = computeProjectAllocation(
      project(),
      [step("s1", { requiredSkill: "design" })],
      [member("A")],
      DATE,
    );
    expect(alloc.assignments).toEqual({});
    expect(alloc.notes.join(" ")).toContain("design");
    for (const n of alloc.notes) NO_EM_DASH(n);
    expect(alloc.perMember).toEqual([{ userId: "A", assignedMin: 0 }]);
  });

  it("assigns to whoever finishes earliest (min-completion-time)", () => {
    const alloc = computeProjectAllocation(
      project(),
      [step("s1")],
      [
        member("B", { dailyCapacityMin: 30 }),
        member("A", { dailyCapacityMin: 120 }),
      ],
      DATE,
    );
    expect(alloc.assignments).toEqual({ s1: "A" });
    const a = alloc.perMember.find((m) => m.userId === "A")!;
    expect(a.assignedMin).toBe(64);
    expect(a.projectedFinish).toBe(DATE);
    expect(alloc.projectedFinish).toBe(DATE);
  });

  it("a manual assignment always wins and is never re-proposed", () => {
    const alloc = computeProjectAllocation(
      project(),
      [step("s1", { assignee: "B" })],
      [
        member("A", { dailyCapacityMin: 120 }),
        member("B", { dailyCapacityMin: 30 }),
      ],
      DATE,
    );
    expect(alloc.assignments).toEqual({});
    expect(alloc.perMember.find((m) => m.userId === "B")!.assignedMin).toBe(64);
    expect(alloc.perMember.find((m) => m.userId === "A")!.assignedMin).toBe(0);
    expect(alloc.projectedFinish).toBe("2026-06-10"); // 30 min/day × 3 days
  });

  it("time off shifts the assignment to whoever is actually around", () => {
    const away = ["2026-06-08", "2026-06-09", "2026-06-10", "2026-06-11"];
    const alloc = computeProjectAllocation(
      project(),
      [step("s1")],
      [member("A", { dailyCapacityMin: 120, timeOff: away }), member("B")],
      DATE,
    );
    expect(alloc.assignments).toEqual({ s1: "B" });
  });

  it("proficiency speeds the work: the specialist finishes first and gets it", () => {
    const alloc = computeProjectAllocation(
      project(),
      [step("s1", { requiredSkill: "code" })],
      [
        member("B", { skills: [{ skill: "code", level: 3 }] }),
        member("A", { skills: [{ skill: "code", level: 5 }] }),
      ],
      DATE,
    );
    expect(alloc.assignments).toEqual({ s1: "A" });
    // Level 5 → speed 1.25 → round(64 / 1.25) = 51 assigned minutes.
    expect(alloc.perMember.find((m) => m.userId === "A")!.assignedMin).toBe(51);
  });

  it("near ties prefer the narrowest skill set (save the generalists)", () => {
    const alloc = computeProjectAllocation(
      project(),
      [step("s1", { requiredSkill: "design" })],
      [
        member("B", {
          skills: [
            { skill: "design", level: 3 },
            { skill: "code", level: 3 },
          ],
        }),
        member("A", { skills: [{ skill: "design", level: 3 }] }),
      ],
      DATE,
    );
    expect(alloc.assignments).toEqual({ s1: "A" });
  });

  it("independent steps spread across the team in parallel", () => {
    const alloc = computeProjectAllocation(
      project(),
      [step("s1", { order: 0 }), step("s2", { order: 1 })],
      [member("A"), member("B")],
      DATE,
    );
    expect(alloc.assignments).toEqual({ s1: "A", s2: "B" });
    expect(alloc.projectedFinish).toBe("2026-06-09");
  });
});

// ── Prompt context ──────────────────────────────────────────────────────────

describe("projectContextFor", () => {
  it("compact entries, nearest deadline first, capped at 8", () => {
    const near = project({ id: "N", title: "Near", targetDate: "2026-06-12" });
    const far = project({ id: "F", title: "Far", targetDate: "2026-08-01" });
    const dateless = project({ id: "D", title: "Dateless" });
    const steps = {
      N: [
        step("n1", { projectId: "N" }),
        step("n2", { projectId: "N", status: "done" }),
      ],
      F: [step("f1", { projectId: "F" })],
      D: [step("d1", { projectId: "D" })],
    };
    const ctx = projectContextFor([dateless, far, near], steps, DATE);
    expect(ctx.map((e) => e.id)).toEqual(["N", "F", "D"]);
    expect(ctx[0]).toEqual({
      id: "N",
      title: "Near",
      targetDate: "2026-06-12",
      health: projectHealthFor(near, steps.N, { refDate: DATE }),
      remainingMin: 64,
      nextStepTitle: "Step n1",
      stepsDone: 1,
      stepsTotal: 2,
    });

    const many = Array.from({ length: 10 }, (_, i) =>
      project({ id: `M${i}`, title: `M${i}` }),
    );
    const manySteps = Object.fromEntries(
      many.map((p) => [p.id, [step(`${p.id}-s`, { projectId: p.id })]]),
    );
    expect(projectContextFor(many, manySteps, DATE).length).toBe(8);
  });

  it("shelved and done projects never reach the prompt", () => {
    const shelved = project({ id: "S", status: "shelved" });
    expect(projectContextFor([shelved], { S: [step("s1")] }, DATE)).toEqual([]);
  });
});

// ── Commitment pairing: work that belongs to a commitment lands INSIDE it ────
//
// A project can be a COMMITMENT project (the report that is part of the job,
// the coursework that is part of the class) or a personal one. Unpaired, every
// project's sessions sweep the generic free window, which put work-project time
// in the evening — the user is already at work 09:00–17:00, and the work
// belongs there. Pairing keys off the commitment's own id and carries a
// `timing`: `during` carves sessions out of the commitment's span, `around`
// keeps it as calendar + context and places in free time (you cannot write the
// lab report during the lecture).

describe("placeProjectBlocks — projects paired to a commitment", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;

  /** The profile, plus whichever commitments a case needs. */
  const withCommitments = (...cs: Commitment[]): OnboardingProfile => ({
    ...profile,
    commitments: cs,
  });

  const placeFor = (
    prof: OnboardingProfile,
    blocks: PlanBlock[],
    projects: Project[],
    steps: Record<string, ProjectStep[]>,
  ) =>
    placeProjectBlocks(
      blocks,
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      projects,
      steps,
      undefined,
      { refDate: DATE },
    );

  /** The commitment as the day plan actually carries it (schedule.ts shape). */
  const commitBlock = (start = "09:00", end = "17:00") => ({
    ...block("commit-work-0", "Work", start, end),
    kind: "work" as const,
  });

  it("a `during` pairing wins over a goal link", () => {
    // Whose hours the work spends is a stronger and more consequential claim
    // than what kind of activity it resembles, so the commitment takes it.
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      linkedGoalLabel: "Digital art",
    });
    const art = block("goal-digital-art", "Digital art", "20:55", "21:40");
    const { blocks: placed } = placeFor(
      withCommitments(workCommitment),
      [commitBlock(), art],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T09:00:00Z`);
    expect(placed[0].parentUid).toBe("commit-work-0");
  });

  it("places a `during` session INSIDE the commitment, not after it", () => {
    // Unpaired, this same setup sweeps to 17:00 (the suite above pins that).
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor(
      withCommitments(workCommitment),
      [commitBlock()],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T09:00:00Z`);
    expect(placed[0].end).toBe(`${DATE}T10:00:00Z`);
  });

  it("stacks sessions down the commitment instead of overlapping them", () => {
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 180,
    });
    const { blocks: placed } = placeFor(
      withCommitments(workCommitment),
      [commitBlock()],
      [paired],
      { P: [step("a", { order: 0 }), step("b", { order: 1 })] },
    );
    expect(placed).toHaveLength(2);
    // Sequential, inside the span — never two blocks on the same minutes.
    expect(placed[0].start).toBe(`${DATE}T09:00:00Z`);
    expect(placed[1].start).toBe(placed[0].end);
    for (const b of placed) {
      expect(b.start >= `${DATE}T09:00:00Z`).toBe(true);
      expect(b.end <= `${DATE}T17:00:00Z`).toBe(true);
    }
  });

  it("respects other blocks sitting inside the commitment (lunch, meetings)", () => {
    // Only the commitment ITSELF stops being an obstacle to its own work.
    // Everything else inside the span still is: schedule.ts splits a
    // commitment around lunch into two segments, and a morning full of
    // meetings is genuinely occupied. With 09:00–12:00 booked and lunch
    // running to 12:45, the session's first real opening is 12:45.
    const meeting = { ...block("meeting", "Standups", "09:00", "12:00") };
    const lunch = { ...block("lunch", "Lunch", "12:00", "12:45") };
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor(
      withCommitments(workCommitment),
      [
        { ...commitBlock("09:00", "12:00") },
        { ...commitBlock("12:45", "17:00"), uid: "commit-work-0-1" },
        meeting,
        lunch,
      ],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T12:45:00Z`);
    // Still inside the commitment, never spilling past its end.
    expect(placed[0].end <= `${DATE}T17:00:00Z`).toBe(true);
  });

  it("gives a paired project no session on a day its commitment is off", () => {
    // DATE is a Monday; this commitment only runs Tuesdays.
    const tuesdayOnly: Commitment = { ...workCommitment, days: ["TU"] };
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor(
      withCommitments(tuesdayOnly),
      [],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toEqual([]);
  });

  it("caps the daily budget at what the commitment can actually hold", () => {
    // A one-hour class cannot host the 3 hours the project asks for.
    const shortClass: Commitment = {
      ...workCommitment,
      id: "c-class",
      type: "class",
      label: "Chem 201",
      start: "09:00",
      end: "10:00",
    };
    const paired = project({
      commitment: { id: "c-class", timing: "during" },
      dailyBudgetMin: 180,
    });
    const { blocks: placed } = placeFor(
      withCommitments(shortClass),
      [{ ...commitBlock("09:00", "10:00") }],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T09:00:00Z`);
    expect(placed[0].end).toBe(`${DATE}T10:00:00Z`); // clipped to the span
  });

  it("places `around` work in free time, never inside the commitment", () => {
    const lecture: Commitment = {
      ...workCommitment,
      id: "c-class",
      type: "class",
      label: "Chem 201",
      start: "09:00",
      end: "10:00",
    };
    const paired = project({ commitment: { id: "c-class", timing: "around" } });
    const { blocks: placed } = placeFor(
      withCommitments(lecture),
      [{ ...commitBlock("09:00", "10:00") }],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    // Outside the lecture — the ordinary free sweep, which starts at wake+0.2L
    // (10:12) and here clears the 10:00 end.
    expect(placed[0].start >= `${DATE}T10:00:00Z`).toBe(true);
  });

  it("defaults timing from the commitment's type when the user hasn't picked", () => {
    // work → during (you are there for hours; the work belongs in them)…
    const atWork = project({ commitment: { id: "c-work" } });
    const { blocks: during } = placeFor(
      withCommitments(workCommitment),
      [commitBlock()],
      [atWork],
      { P: [step("a")] },
    );
    expect(during[0].start).toBe(`${DATE}T09:00:00Z`);

    // …class → around (the lecture IS the hour; its work cannot be inside it).
    const lecture: Commitment = {
      ...workCommitment,
      id: "c-class",
      type: "class",
      start: "09:00",
      end: "10:00",
    };
    const forClass = project({ commitment: { id: "c-class" } });
    const { blocks: around } = placeFor(
      withCommitments(lecture),
      [{ ...commitBlock("09:00", "10:00") }],
      [forClass],
      { P: [step("a")] },
    );
    expect(around[0].start >= `${DATE}T10:00:00Z`).toBe(true);
  });

  it("degrades to a personal project when the commitment is gone", () => {
    // Deleting a commitment must never strand the project's work.
    const orphaned = project({ commitment: { id: "c-deleted" } });
    const { blocks: placed } = placeFor(withCommitments(), [], [orphaned], {
      P: [step("a")],
    });
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T10:12:00Z`); // the free-window sweep
  });

  it("does not bill `during` minutes twice against the obligated ceiling", () => {
    // The commitment block already contributes its 8 hours. A session carved
    // out of it spends the SAME minutes, so counting both would invent
    // obligated hours the user never works and fire the note on a normal day.
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { notes } = placeFor(
      withCommitments(workCommitment),
      [commitBlock()],
      [paired],
      { P: [step("a")] },
    );
    expect(notes.filter((n) => n.includes("obligated work"))).toEqual([]);
  });

  it("reads the session's copy as time you are already there for", () => {
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor(
      withCommitments(workCommitment),
      [commitBlock()],
      [paired],
      { P: [step("a")] },
    );
    expect(placed[0].recommendation).toContain("Work");
    NO_EM_DASH(placed[0].recommendation);
  });
});

// ── expandSchedule integration: pairing through the REAL day pipeline ────────
//
// The unit suite above drives placeProjectBlocks directly. This one runs the
// whole builder — commitments laid down as base-schedule anchors, meals, wind
// down, then projects — because that ordering is exactly what used to push a
// work project's session into the evening: the commitment block was already
// BUSY by the time projects placed.

describe("expandSchedule — a project paired to a commitment", () => {
  const busyProfile: OnboardingProfile = {
    ...profile,
    commitments: [workCommitment],
  };
  const min = (iso: string) => {
    const m = /T(\d{2}):(\d{2})/.exec(iso)!;
    return Number(m[1]) * 60 + Number(m[2]);
  };

  it("puts the session inside work hours, where an unpaired one lands after", () => {
    const steps = { P: [step("a")] };

    // Unpaired: the old behavior. The 09:00-17:00 block is busy, so deadline
    // work is swept to the far side of the working day.
    const personal = expandSchedule(
      buildBaseSchedule(busyProfile),
      busyProfile,
      DATE,
      undefined,
      [],
      { projects: [project()], projectSteps: steps },
    );
    const before = personal.blocks.find((b) => b.uid === projectUid("P", "a"))!;
    expect(min(before.start)).toBeGreaterThanOrEqual(17 * 60);

    // Paired `during`: the same work, now inside the hours it belongs to.
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const plan = expandSchedule(
      buildBaseSchedule(busyProfile),
      busyProfile,
      DATE,
      undefined,
      [],
      { projects: [paired], projectSteps: steps },
    );
    expect(() => GeneratedDayPlan.parse(plan)).not.toThrow();
    const after = plan.blocks.find((b) => b.uid === projectUid("P", "a"))!;
    expect(after).toBeDefined();
    expect(min(after.start)).toBeGreaterThanOrEqual(9 * 60);
    expect(min(after.end)).toBeLessThanOrEqual(17 * 60);
  });

  it("never lands on the lunch the commitment is split around", () => {
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 90,
    });
    const plan = expandSchedule(
      buildBaseSchedule(busyProfile),
      busyProfile,
      DATE,
      undefined,
      [],
      { projects: [paired], projectSteps: { P: fourSteps() } },
    );
    const lunch = plan.blocks.find((b) => b.uid === "break-lunch");
    expect(lunch).toBeDefined();
    for (const b of plan.blocks.filter((x) => x.uid?.startsWith("project-"))) {
      const overlaps =
        min(b.start) < min(lunch!.end) && min(lunch!.start) < min(b.end);
      expect(overlaps).toBe(false);
    }
  });

  it("keeps the day valid and the sessions non-overlapping with each other", () => {
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 240,
    });
    const plan = expandSchedule(
      buildBaseSchedule(busyProfile),
      busyProfile,
      DATE,
      undefined,
      [],
      { projects: [paired], projectSteps: { P: fourSteps() } },
    );
    expect(() => GeneratedDayPlan.parse(plan)).not.toThrow();
    const sessions = plan.blocks
      .filter((b) => b.uid?.startsWith("project-"))
      .sort((a, b) => min(a.start) - min(b.start));
    expect(sessions.length).toBeGreaterThan(1);
    for (let i = 1; i < sessions.length; i++) {
      expect(min(sessions[i].start)).toBeGreaterThanOrEqual(
        min(sessions[i - 1].end),
      );
    }
  });
});

// ── Pairing hazards found in adversarial review ─────────────────────────────
//
// Each of these was a real, reachable failure before the fix. They live
// together because they share one root: a paired project's calendar and its
// placement window are derived from a commitment, and "derived" opened three
// doors that the unpaired path never had.

describe("placeProjectBlocks — pairing edge cases that used to break", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;
  const withCommitments = (...cs: Commitment[]): OnboardingProfile => ({
    ...profile,
    commitments: cs,
  });
  const placeFor = (
    prof: OnboardingProfile,
    blocks: PlanBlock[],
    projects: Project[],
    steps: Record<string, ProjectStep[]>,
  ) =>
    placeProjectBlocks(
      blocks,
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      projects,
      steps,
      undefined,
      { refDate: DATE },
    );
  const commitBlock = (
    uid: string,
    title: string,
    start: string,
    end: string,
  ) => ({ ...block(uid, title, start, end), kind: "work" as const });

  // The project's own working days intersected with the commitment's could
  // come out EMPTY, which no unpaired project could ever produce. capacityFill
  // then walked the calendar looking for a working day that would never come:
  // `worked` stayed 0, the horizon guard never tripped, and the date marched
  // until it left the representable range and THREW, taking the whole day plan
  // down with it. One such project used to break the user's entire day.
  it("survives working days that don't overlap the commitment at all", () => {
    const weekendOnly = project({
      commitment: { id: "c-work", timing: "during" },
      workingDays: ["SA", "SU"], // the commitment runs MO-FR
    });
    const prof = withCommitments(workCommitment);

    expect(() =>
      placeFor(
        prof,
        [commitBlock("commit-work-0", "Work", "09:00", "17:00")],
        [weekendOnly],
        {
          P: [step("a")],
        },
      ),
    ).not.toThrow();
    expect(() =>
      computeProjectSchedule(weekendOnly, [step("a")], {
        refDate: DATE,
        commitments: [workCommitment],
      }),
    ).not.toThrow();
  });

  it("says WHY a non-overlapping pairing has nowhere to go", () => {
    const weekendOnly = project({
      commitment: { id: "c-work", timing: "during" },
      workingDays: ["SA", "SU"],
    });
    const prof = withCommitments(workCommitment);
    const { blocks: placed, notes } = placeFor(
      prof,
      [commitBlock("commit-work-0", "Work", "09:00", "17:00")],
      [weekendOnly],
      { P: [step("a")] },
    );
    expect(placed).toEqual([]);
    // Silent starvation is the thing the honesty doctrine forbids.
    expect(notes.some((n) => n.includes("doesn't run"))).toBe(true);
    for (const n of notes) NO_EM_DASH(n);

    // The project's own timeline says the same thing, not just the day.
    const sched = computeProjectSchedule(weekendOnly, [step("a")], {
      refDate: DATE,
      commitments: [workCommitment],
    });
    expect(sched.notes.some((n) => n.includes("doesn't run"))).toBe(true);
  });

  // The busy-set carve-out keyed on "a commit- block inside the paired span",
  // which cannot tell a SEGMENT OF THE CONTAINER from a DIFFERENT commitment
  // that merely nests inside it. A session was placed straight on top of a real
  // standup the user is actually required to attend.
  it("never lands on a DIFFERENT commitment nested inside the paired one", () => {
    const standup: Commitment = {
      ...workCommitment,
      id: "c-standup",
      label: "Standup",
      start: "09:00",
      end: "10:00",
    };
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor(
      withCommitments(workCommitment, standup),
      [
        commitBlock("commit-work-0", "Work", "09:00", "17:00"),
        commitBlock("commit-standup-1", "Standup", "09:00", "10:00"),
      ],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    // Clear of the standup, still inside the workday.
    expect(placed[0].start).toBe(`${DATE}T10:00:00Z`);
  });

  // The mirror of the above: pairing TO the nested commitment. The enclosing
  // workday block used to saturate the standup's span, so the session was
  // dropped every single day with "the day was too full".
  it("places work paired to a commitment nested inside a bigger one", () => {
    const standup: Commitment = {
      ...workCommitment,
      id: "c-standup",
      label: "Standup",
      start: "09:00",
      end: "10:00",
    };
    const paired = project({
      commitment: { id: "c-standup", timing: "during" },
    });
    const { blocks: placed, notes } = placeFor(
      withCommitments(workCommitment, standup),
      [
        commitBlock("commit-work-0", "Work", "09:00", "17:00"),
        commitBlock("commit-standup-1", "Standup", "09:00", "10:00"),
      ],
      [paired],
      { P: [step("a")] },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].start).toBe(`${DATE}T09:00:00Z`);
    expect(notes.some((n) => n.includes("too full"))).toBe(false);
  });

  // Moving a `during` session does not change whose minutes it spends. The
  // ceiling note used to fire purely because the user nudged a block.
  it("keeps a DRAGGED during-session single-billed against the ceiling", () => {
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { notes } = placeProjectBlocks(
      [commitBlock("commit-work-0", "Work", "09:00", "17:00")],
      withCommitments(workCommitment),
      DATE,
      curve,
      SLEEP_MIN,
      [paired],
      { P: [step("a")] },
      undefined,
      {
        refDate: DATE,
        patches: new Map([[projectUid("P", "a"), { startLocal: "14:00" }]]),
      },
    );
    expect(notes.filter((n) => n.includes("obligated work"))).toEqual([]);
  });
});

// ── Headspace, containment, and the honest cross-project answer ─────────────
// The capacity forecast (capacity.ts) is what makes `ProjectCapacityCtx` a
// real answer instead of a reserved slot. Three consequences are tested here:
// a `during` budget clamped to declared headspace rather than the whole span,
// the two hazards `headspaceMin: 0` opens, and containment on placed blocks.

describe("headspace: a `during` budget is clamped to the penetrable part", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;

  const withCommitments = (...cs: Commitment[]): OnboardingProfile => ({
    ...profile,
    commitments: cs,
  });
  const commitBlock = (
    uid: string,
    title: string,
    start: string,
    end: string,
  ) => ({ ...block(uid, title, start, end), kind: "work" as const });

  const placeFor = (
    prof: OnboardingProfile,
    blocks: PlanBlock[],
    projects: Project[],
    steps: Record<string, ProjectStep[]>,
  ) =>
    placeProjectBlocks(
      blocks,
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      projects,
      steps,
      undefined,
      {
        refDate: DATE,
      },
    );

  const bigStep = step("a", { estimateMin: 600 });

  it("clamps to headspaceMin, not to the eight-hour span", () => {
    const prof = withCommitments({ ...workCommitment, headspaceMin: 90 });
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 300,
    });
    const { blocks: placed } = placeFor(
      prof,
      [commitBlock("commit-work-0", "Work", "09:00", "17:00")],
      [paired],
      { P: [bigStep] },
    );
    expect(placed).toHaveLength(1);
    // 90 minutes of headspace, and the auto-session clamp caps at 90 anyway —
    // what matters is that 300 did not survive, and neither did the span.
    expect(placed[0].start).toBe(`${DATE}T09:00:00Z`);
    expect(placed[0].end).toBe(`${DATE}T10:30:00Z`);
  });

  it("an UNSET headspace changes nothing: the span is still the fallback", () => {
    const prof = withCommitments(workCommitment);
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 300,
    });
    const { blocks: placed } = placeFor(
      prof,
      [commitBlock("commit-work-0", "Work", "09:00", "17:00")],
      [paired],
      { P: [bigStep] },
    );
    // The session clamp (90) governs, exactly as before the field existed.
    expect(placed).toHaveLength(1);
    expect(placed[0].end).toBe(`${DATE}T10:30:00Z`);
  });

  it("the whole-week schedule shortens when headspace narrows", () => {
    const prof = withCommitments({ ...workCommitment, headspaceMin: 30 });
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 300,
    });
    const ctx = {
      refDate: DATE,
      commitments: prof.commitments,
      capacity: weeklyCapacity(prof),
    };
    const tight = computeProjectSchedule(paired, [bigStep], ctx);
    const roomy = computeProjectSchedule(paired, [bigStep], {
      ...ctx,
      commitments: [workCommitment],
    });
    // Same effort, less room per day → the finish moves OUT, because it did.
    expect(tight.projectedFinish).toBeDefined();
    expect(roomy.projectedFinish).toBeDefined();
    expect(tight.projectedFinish! > roomy.projectedFinish!).toBe(true);
  });
});

describe("headspaceMin: 0 — the two hazards it opens", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;
  const closed: Commitment = { ...workCommitment, headspaceMin: 0 };
  const prof: OnboardingProfile = { ...profile, commitments: [closed] };
  const paired = project({
    commitment: { id: "c-work", timing: "during" },
    dailyBudgetMin: 120,
  });
  const ctx = {
    refDate: DATE,
    commitments: prof.commitments,
    capacity: weeklyCapacity(prof),
  };

  // HAZARD 1 — the spin. A zero budget makes the fill's remaining total stop
  // decreasing: every day is a working day, every day allocates nothing, and
  // the walk runs to FILL_MAX_WORKING_DAYS (10,000 dates) to reach the same
  // answer. The guard must recognise it before the walk starts.
  it("does not walk the horizon: a closed container terminates at once", () => {
    const steps = Array.from({ length: 120 }, (_, i) =>
      step(`s${i}`, { order: i, estimateMin: 240 }),
    );
    const started = Date.now();
    const sched = computeProjectSchedule(paired, steps, ctx);
    // Generous: the unguarded walk is 10,000 days × 120 steps per read. This
    // is a termination assertion, not a benchmark.
    expect(Date.now() - started).toBeLessThan(2000);
    expect(sched.projectedFinish).toBeUndefined();
    for (const s of sched.steps) expect(s.sessions).toEqual([]);
  });

  // HAZARD 2 — the NaN. `remaining / budget` is 0/0, and NaN sorts as NaN in
  // the candidate order, so nothing downstream may divide by this budget.
  it("emits no NaN anywhere in the computed schedule", () => {
    const sched = computeProjectSchedule(paired, [step("a"), step("b")], ctx);
    for (const n of [
      sched.totalRemainingMin,
      sched.bufferDays,
      sched.bufferConsumedPct,
      sched.chainCompletePct,
    ]) {
      expect(Number.isFinite(n)).toBe(true);
    }
    for (const s of sched.steps) {
      expect(Number.isFinite(s.effortMin)).toBe(true);
      expect(Number.isFinite(s.remainingMin)).toBe(true);
      if (s.slackDays !== undefined)
        expect(Number.isFinite(s.slackDays)).toBe(true);
    }
    // The Monte Carlo has no finish to simulate; no range beats a NaN date.
    expect(sched.finishP50).toBeUndefined();
    expect(sched.finishP85).toBeUndefined();
  });

  it("is never today's project, and never sorts ahead of a real one", () => {
    const open = project({ id: "Q", title: "Open work" });
    const pick = pickTodayProject(
      [paired, open],
      { P: [step("a")], Q: [step("q", { projectId: "Q" })] },
      DATE,
      undefined,
      prof.commitments,
      prof,
    );
    expect(pick?.project.id).toBe("Q");
    // Alone, there is honestly nothing to pick.
    expect(
      pickTodayProject(
        [paired],
        { P: [step("a")] },
        DATE,
        undefined,
        prof.commitments,
        prof,
      ),
    ).toBeNull();
  });

  // A declaration, not a misconfiguration. Repeating it every morning would be
  // a standing nudge to undo a deliberate choice (§4.5 forbids re-engagement
  // nudges), so the day plan stays quiet and the project's own view explains.
  it("places nothing during it, and the DAY PLAN says nothing about it", () => {
    const { blocks: placed, notes } = placeProjectBlocks(
      [
        {
          ...block("commit-work-0", "Work", "09:00", "17:00"),
          kind: "work" as const,
        },
      ],
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      [paired],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(placed).toEqual([]);
    expect(notes.filter((n) => n.includes("Work"))).toEqual([]);
  });

  it("explains itself once, in the project's own view", () => {
    const said = computeProjectSchedule(paired, [step("a")], ctx).notes.filter(
      (n) => n.includes("Work"),
    );
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("no room inside it");
    // Enum values are not copy: "during"/"around" only read if the editor
    // happens to use those exact two words.
    expect(said[0]).not.toMatch(/\bduring\b|\baround it instead of\b/);
    NO_EM_DASH(said[0]);
  });

  it("leaves an `around` pairing completely alone", () => {
    // Headspace is about what fits INSIDE. Work that happens in free time
    // borrows nothing from the commitment's span.
    const around = project({ commitment: { id: "c-work", timing: "around" } });
    const { blocks: placed } = placeProjectBlocks(
      [],
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      [around],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(placed).toHaveLength(1);
  });
});

describe("containment: a `during` session names its commitment", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;
  const prof: OnboardingProfile = { ...profile, commitments: [workCommitment] };
  const commitBlock = (
    uid: string,
    title: string,
    start: string,
    end: string,
  ) => ({
    ...block(uid, title, start, end),
    kind: "work" as const,
  });
  const placeFor = (
    blocks: PlanBlock[],
    projects: Project[],
    steps: Record<string, ProjectStep[]>,
  ) =>
    placeProjectBlocks(
      blocks,
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      projects,
      steps,
      undefined,
      {
        refDate: DATE,
      },
    );

  it("sets parentUid to the commitment block it landed inside", () => {
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor(
      [commitBlock("commit-work-0", "Work", "09:00", "17:00")],
      [paired],
      { P: [step("a")] },
    );
    expect(placed[0].parentUid).toBe("commit-work-0");
  });

  it("picks the SEGMENT that actually contains it, not the whole day", () => {
    // schedule.ts splits a commitment around lunch; both segments carry the
    // label, so the container is chosen by TIME.
    const paired = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 60,
    });
    const { blocks: placed } = placeFor(
      [
        commitBlock("commit-work-0-0", "Work", "09:00", "12:30"),
        commitBlock("commit-work-0-1", "Work", "13:15", "17:00"),
      ],
      [paired],
      { P: [step("a")] },
    );
    expect(placed[0].parentUid).toBe("commit-work-0-0");
  });

  it("is a HINT: a missing container degrades to no parent, never an error", () => {
    // The commitment runs today, so the session still places inside its span
    // — the day's timeline just does not carry the block (a caller placing
    // project blocks against a partial day).
    const paired = project({ commitment: { id: "c-work", timing: "during" } });
    const { blocks: placed } = placeFor([], [paired], { P: [step("a")] });
    expect(placed).toHaveLength(1);
    expect(placed[0].parentUid).toBeUndefined();
  });

  it("a personal project's session claims no parent", () => {
    const { blocks: placed } = placeFor([], [project()], { P: [step("a")] });
    expect(placed).toHaveLength(1);
    expect(placed[0].parentUid).toBeUndefined();
  });
});

describe("cross-project reconciliation — truth, never a score", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;

  const three = [
    project({
      id: "A",
      title: "A",
      dailyBudgetMin: 90,
      targetDate: "2026-07-01",
    }),
    project({
      id: "B",
      title: "B",
      dailyBudgetMin: 90,
      targetDate: "2026-07-02",
    }),
    project({
      id: "C",
      title: "C",
      dailyBudgetMin: 90,
      targetDate: "2026-07-03",
    }),
  ];
  const threeSteps = {
    A: [step("a", { projectId: "A" })],
    B: [step("b", { projectId: "B" })],
    C: [step("c", { projectId: "C" })],
  };

  it("charges a goal-linked project to the goal's own pool, not to free time", () => {
    // A1's scenario. `freeMin` already subtracts every goal block, so charging
    // a linked project's demand to the free pool double-counted it AND named
    // an innocent project as the one being squeezed. §4.4 exists so the person
    // can resolve contention; a wrong NAME is worse than a wrong total.
    const prof: OnboardingProfile = {
      ...profile,
      goals: [
        {
          label: "Digital art",
          category: "create",
          cadencePerWeek: 7,
          byDays: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          durationMin: 120,
          preferredWindow: "anytime",
          commuteMin: 0,
        },
      ],
    } as OnboardingProfile;
    const ctx = {
      refDate: DATE,
      commitments: prof.commitments,
      capacity: weeklyCapacity(prof),
    };
    const linked = project({
      id: "LINKED",
      title: "Linked",
      dailyBudgetMin: 400,
      targetDate: "2026-07-01",
      linkedGoalLabel: "Digital art",
    });
    const other = project({
      id: "OTHER",
      title: "Other",
      dailyBudgetMin: 400,
      targetDate: "2026-07-02",
    });
    const c = reconcileProjectBudgets([linked, other], ctx);
    const mon = c.days.filter((d) => d.weekday === "MO");
    const free = mon.find((d) => d.pool.kind === "free");
    const goal = mon.find((d) => d.pool.kind === "goal");
    // Two separate pools, and the linked project is in the goal one.
    expect(goal).toBeDefined();
    expect(goal!.shares.map((x) => x.projectId)).toEqual(["LINKED"]);
    expect(free!.shares.map((x) => x.projectId)).toEqual(["OTHER"]);
    // The unlinked project gets the whole free pool, undiminished.
    expect(free!.grantedMin).toBe(Math.min(400, ctx.capacity.MO.freeMin));
    // And the goal pool is bounded by the goal's own block, not by free time.
    expect(goal!.capacityMin).toBeLessThanOrEqual(120);
  });

  /**
   * The goal pool's own arithmetic. Every case below was found by review
   * executing it BY HAND against an unguarded implementation — the pool had a
   * single test that asserted `pool.kind` and nothing else, so a rekey could
   * have silently reverted any of it.
   */
  describe("the goal pool", () => {
    const withGoal = (over: Partial<Goal> = {}): OnboardingProfile =>
      ({
        ...profile,
        goals: [
          {
            label: "Digital art",
            category: "create",
            cadencePerWeek: 7,
            byDays: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
            durationMin: 120,
            preferredWindow: "anytime",
            commuteMin: 0,
            ...over,
          },
        ],
      }) as OnboardingProfile;

    const ctxFor = (prof: OnboardingProfile) => ({
      refDate: DATE,
      commitments: prof.commitments,
      capacity: weeklyCapacity(prof),
    });

    const linked = (over: Partial<Project> = {}) =>
      project({
        id: "LINKED",
        title: "Linked",
        dailyBudgetMin: 60,
        linkedGoalLabel: "Digital art",
        ...over,
      });

    it("keys on the goal, so a same-slug impostor cannot claim it", () => {
      // "Digital art 2" slugs to the second-sitting form of "Digital art".
      // The placer refuses it; the forecast must refuse it too, or the two
      // disagree about which goal a link names.
      const prof = withGoal({ label: "Digital art 2" });
      const c = reconcileProjectBudgets([linked()], ctxFor(prof));
      const mon = c.days.filter((d) => d.weekday === "MO");
      expect(mon.some((d) => d.pool.kind === "goal")).toBe(false);
      expect(
        mon.find((d) => d.pool.kind === "free")?.shares[0]?.projectId,
      ).toBe("LINKED");
    });

    it("leaves NO pool for a goal that cannot hold one session", () => {
      // A key worth zero still reads as "there is a pool" to a presence test,
      // which reported a project wholly squeezed on days its work schedules
      // out of free time without trouble.
      const prof = withGoal({ durationMin: 10 });
      const c = reconcileProjectBudgets([linked()], ctxFor(prof));
      const mon = c.days.filter((d) => d.weekday === "MO");
      expect(mon.some((d) => d.pool.kind === "goal")).toBe(false);
      const free = mon.find((d) => d.pool.kind === "free");
      expect(free?.shares[0]?.projectId).toBe("LINKED");
      expect(free!.shortfallMin).toBe(0);
    });

    it("uses the goal pool when it can hold what this project asks per session", () => {
      const prof = withGoal();
      const c = reconcileProjectBudgets([linked()], ctxFor(prof));
      const goal = c.days.find(
        (d) => d.weekday === "MO" && d.pool.kind === "goal",
      );
      expect(goal).toBeDefined();
      expect(goal!.pool).toMatchObject({ kind: "goal", id: "digital-art" });
      expect(goal!.capacityMin).toBeLessThanOrEqual(120);
    });

    it("does not double-count against free time", () => {
      // `freeMin` already subtracts every skeleton block, goal blocks
      // included, so a linked project charged to free was charged twice.
      const prof = withGoal();
      const cap = weeklyCapacity(prof);
      const other = project({
        id: "OTHER",
        title: "Other",
        dailyBudgetMin: 60,
      });
      const c = reconcileProjectBudgets([linked(), other], ctxFor(prof));
      const free = c.days.find(
        (d) => d.weekday === "MO" && d.pool.kind === "free",
      );
      expect(free!.shares.map((x) => x.projectId)).toEqual(["OTHER"]);
      expect(free!.capacityMin).toBe(cap.MO.freeMin);
    });

    it("an unlinked project is unaffected by the goal existing", () => {
      const prof = withGoal();
      const bare = project({ id: "BARE", title: "Bare", dailyBudgetMin: 60 });
      const c = reconcileProjectBudgets([bare], ctxFor(prof));
      const mon = c.days.filter((d) => d.weekday === "MO");
      expect(mon).toHaveLength(1);
      expect(mon[0]!.pool.kind).toBe("free");
    });
  });

  it("reports the shortfall as DATA when the day cannot hold the promises", () => {
    // A near-solid weekday: the free pool is far under 3 × 90.
    const busy: Commitment = {
      ...workCommitment,
      start: "08:00",
      end: "21:00",
    };
    const prof: OnboardingProfile = { ...profile, commitments: [busy] };
    const ctx = {
      refDate: DATE,
      commitments: prof.commitments,
      capacity: weeklyCapacity(prof),
    };
    const c = reconcileProjectBudgets(three, ctx);
    expect(c.shortfallMin).toBeGreaterThan(0);
    expect(c.squeezed.length).toBeGreaterThan(0);
    // Earliest target date is served first — the day's own priority order.
    // (Every one of the three still loses minutes on a day this tight; what
    // the order decides is WHO loses them.)
    const monday = c.days.find(
      (d) => d.weekday === "MO" && d.pool.kind === "free",
    );
    expect(monday).toBeDefined();
    expect(monday!.shares.map((s) => s.projectId)).toEqual(["A", "B", "C"]);
    const [a, b, cc] = monday!.shares.map((s) => s.grantedMin);
    expect(a).toBeGreaterThanOrEqual(b);
    expect(b).toBeGreaterThanOrEqual(cc);
    expect(cc).toBe(0);
    expect(monday!.wantedMin).toBe(270);
    expect(monday!.grantedMin).toBe(monday!.capacityMin);
    // The three honest levers ride along, so the surface never invents its own.
    expect([...c.levers]).toEqual(["more-minutes", "later-date", "less-scope"]);
  });

  it("an open week is honest: no shortfall, nothing squeezed", () => {
    const ctx = { refDate: DATE, capacity: weeklyCapacity(profile) };
    const c = reconcileProjectBudgets(three, ctx);
    expect(c.shortfallMin).toBe(0);
    expect(c.squeezed).toEqual([]);
    expect(c.days.length).toBeGreaterThan(0);
    for (const d of c.days) expect(d.grantedMin).toBe(d.wantedMin);
  });

  it("keeps the two pools separate: `during` work never competes with free time", () => {
    const prof: OnboardingProfile = {
      ...profile,
      commitments: [{ ...workCommitment, headspaceMin: 120 }],
    };
    const ctx = {
      refDate: DATE,
      commitments: prof.commitments,
      capacity: weeklyCapacity(prof),
    };
    const inside = project({
      id: "A",
      dailyBudgetMin: 90,
      commitment: { id: "c-work", timing: "during" },
    });
    const outside = project({ id: "B", dailyBudgetMin: 90 });
    const c = reconcileProjectBudgets([inside, outside], ctx);
    const monday = c.days.filter((d) => d.weekday === "MO");
    expect(monday.map((d) => d.pool.kind).sort()).toEqual([
      "commitment",
      "free",
    ]);
    expect(c.shortfallMin).toBe(0);
  });

  it("a closed container is not a claimant — it is a closed door", () => {
    const prof: OnboardingProfile = {
      ...profile,
      commitments: [{ ...workCommitment, headspaceMin: 0 }],
    };
    const ctx = {
      refDate: DATE,
      commitments: prof.commitments,
      capacity: weeklyCapacity(prof),
    };
    const shut = project({
      id: "A",
      commitment: { id: "c-work", timing: "during" },
    });
    const c = reconcileProjectBudgets([shut], ctx);
    expect(c.days).toEqual([]);
    expect(c.shortfallMin).toBe(0);
  });

  it("is deterministic and needs no forecast to be safe", () => {
    const ctx = { refDate: DATE };
    expect(reconcileProjectBudgets(three, ctx)).toEqual(
      reconcileProjectBudgets(three, ctx),
    );
    expect(reconcileProjectBudgets(three, ctx).days).toEqual([]);
  });

  it("rides on the placement result without becoming a note", () => {
    const busy: Commitment = {
      ...workCommitment,
      start: "08:00",
      end: "21:00",
    };
    const prof: OnboardingProfile = { ...profile, commitments: [busy] };
    const { notes, contention } = placeProjectBlocks(
      [],
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      three,
      threeSteps,
      undefined,
      { refDate: DATE },
    );
    expect(contention.shortfallMin).toBeGreaterThan(0);
    // WELLBEING_EVIDENCE §4.4: cross-project truth is required, a standing
    // scoreboard is forbidden. The day plan must not narrate the shortfall.
    for (const n of notes) {
      expect(n).not.toMatch(/shortfall|over-?committed|out of capacity/i);
    }
  });
});

// ── Round-1 review findings ────────────────────────────────────────────────

describe("two commitments can share a label", () => {
  const curve = baselineEnergy(profile, DATE);
  const SLEEP_MIN = 23 * 60;
  // Two jobs, both called "Work". Ordinary data, and the case a
  // containment + label test gets wrong: cB nests inside cA's span and wears
  // the same name, so cA reads it as one of its OWN segments.
  const cA: Commitment = { ...workCommitment, id: "c-a" };
  const cB: Commitment = { ...workCommitment, id: "c-b", end: "11:00" };
  const prof: OnboardingProfile = { ...profile, commitments: [cA, cB] };
  const commitBlock = (uid: string, start: string, end: string) => ({
    ...block(uid, "Work", start, end),
    kind: "work" as const,
  });
  const day = [
    commitBlock("commit-work-0", "09:00", "17:00"), // cA
    commitBlock("commit-work-1", "09:00", "11:00"), // cB
  ];

  it("names the commitment the session actually belongs to", () => {
    const paired = project({ commitment: { id: "c-a", timing: "during" } });
    const { blocks: placed } = placeProjectBlocks(
      day,
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      [paired],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].parentUid).toBe("commit-work-0");
  });

  it("treats the label twin as occupied time, not as its own segment", () => {
    // cB runs 09:00-11:00 and is real, attended time. Work paired to cA must
    // start after it, not on top of it.
    const paired = project({ commitment: { id: "c-a", timing: "during" } });
    const { blocks: placed } = placeProjectBlocks(
      day,
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      [paired],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(placed[0].start).toBe(`${DATE}T11:00:00Z`);
  });

  it("does not let the twin inflate the outer commitment's headspace", () => {
    const cap = weeklyCapacity(prof);
    const outer = cap.MO.insideCommitment["c-a"];
    const inner = cap.MO.insideCommitment["c-b"];
    expect(inner).toBe(120);
    // cA is 480 minutes; cB's 120 sit inside it and are not cA's own time.
    expect(outer).toBeLessThanOrEqual(480 - 120);
  });

  it("still resolves a lunch-split commitment to itself", () => {
    // Both segments carry the label and neither matches cA exactly, so they
    // are recognised by the boundary they share with it.
    const paired = project({
      commitment: { id: "c-a", timing: "during" },
      dailyBudgetMin: 60,
    });
    const { blocks: placed } = placeProjectBlocks(
      [
        // cA, split around the midday break; both segments carry its label.
        commitBlock("commit-work-0-0", "09:00", "12:30"),
        commitBlock("commit-work-0-1", "13:15", "17:00"),
        commitBlock("commit-work-1", "09:00", "11:00"), // cB, the label twin
      ],
      prof,
      DATE,
      curve,
      SLEEP_MIN,
      [paired],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(placed).toHaveLength(1);
    expect(placed[0].parentUid).toBe("commit-work-0-0");
  });
});

describe("a frame carrying the person converges on the day plan's answer", () => {
  // The regression this guards: `placeProjectBlocks` forecasts from the
  // profile, while a hand-built `{ refDate, commitments }` fell back to the
  // 60-minute constant — so the timeline and the day plan answered the same
  // question about the same project differently.
  const tight: Commitment = { ...workCommitment, start: "08:00", end: "21:30" };
  const prof: OnboardingProfile = { ...profile, commitments: [tight] };
  const p = project({ targetDate: "2026-12-31" });
  const steps = [step("a", { estimateMin: 600 })];

  it("projectCapacityCtx and a raw profile frame agree exactly", () => {
    const built = computeProjectSchedule(
      p,
      steps,
      projectCapacityCtx(prof, DATE),
    );
    const raw = computeProjectSchedule(p, steps, {
      refDate: DATE,
      commitments: prof.commitments,
      profile: prof,
    });
    expect(raw).toEqual(built);
  });

  it("and both differ from the constant-fallback frame, which is the point", () => {
    const withProfile = computeProjectSchedule(
      p,
      steps,
      projectCapacityCtx(prof, DATE),
    );
    const legacy = computeProjectSchedule(p, steps, {
      refDate: DATE,
      commitments: prof.commitments,
    });
    expect(withProfile.projectedFinish).toBeDefined();
    expect(legacy.projectedFinish).toBeDefined();
    expect(withProfile.projectedFinish).not.toBe(legacy.projectedFinish);
  });

  it("an explicitly set dailyBudgetMin is the caller's and survives", () => {
    const ctx = { refDate: DATE, profile: prof, dailyBudgetMin: 45 };
    const bare = project();
    // 45 governs, not the forecast's median-day answer.
    const withOwn = computeProjectSchedule(
      { ...bare, dailyBudgetMin: 45 },
      steps,
      projectCapacityCtx(prof, DATE),
    );
    expect(computeProjectSchedule(bare, steps, ctx).projectedFinish).toBe(
      withOwn.projectedFinish,
    );
  });

  it("a profile from an older build does not throw", () => {
    // Reachable through the exported entry points against an on-device row.
    const legacy = {
      ...prof,
      goals: undefined,
      commitments: undefined,
    } as unknown as OnboardingProfile;
    expect(() => weeklyCapacity(legacy)).not.toThrow();
    expect(() => projectCapacityCtx(legacy, DATE)).not.toThrow();
  });
});

describe("the headspace clamp is never silent", () => {
  const clamped: Commitment = { ...workCommitment, headspaceMin: 60 };
  const prof: OnboardingProfile = { ...profile, commitments: [clamped] };
  const paired = project({
    commitment: { id: "c-work", timing: "during" },
    dailyBudgetMin: 180,
  });

  it("names both numbers when the clamp actually bites", () => {
    const notes = computeProjectSchedule(
      paired,
      [step("a", { estimateMin: 600 })],
      projectCapacityCtx(prof, DATE),
    ).notes;
    const said = notes.filter((n) => n.includes("180"));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("60");
    NO_EM_DASH(said[0]);
  });

  it("says nothing when the budget already fits", () => {
    const fits = project({
      commitment: { id: "c-work", timing: "during" },
      dailyBudgetMin: 45,
    });
    const notes = computeProjectSchedule(
      fits,
      [step("a")],
      projectCapacityCtx(prof, DATE),
    ).notes;
    expect(notes.filter((n) => n.includes("45"))).toEqual([]);
  });

  it("stays out of the day plan, like every other project-view note", () => {
    const { notes } = placeProjectBlocks(
      [],
      prof,
      DATE,
      baselineEnergy(profile, DATE),
      23 * 60,
      [paired],
      { P: [step("a")] },
      undefined,
      { refDate: DATE },
    );
    expect(notes.filter((n) => n.includes("180"))).toEqual([]);
  });
});

describe("squeezed is not a ranking", () => {
  it("is ordered by id, never by how much each project lost", () => {
    const busy: Commitment = {
      ...workCommitment,
      start: "08:00",
      end: "21:00",
    };
    const prof: OnboardingProfile = { ...profile, commitments: [busy] };
    // "z" is served first (earliest target) and loses least; "a" loses most.
    const projects = [
      project({ id: "z", dailyBudgetMin: 90, targetDate: "2026-07-01" }),
      project({ id: "a", dailyBudgetMin: 90, targetDate: "2026-07-03" }),
    ];
    const c = reconcileProjectBudgets(projects, projectCapacityCtx(prof, DATE));
    expect(c.squeezed).toEqual(["a", "z"]);
    expect(c.squeezed).toEqual([...c.squeezed].sort());
  });
});
