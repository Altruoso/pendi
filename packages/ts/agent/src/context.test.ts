import { describe, expect, it, vi } from "vitest";
import type { OnboardingProfile } from "@pendi/types";
import { buildContextBlock } from "./context";
import type { ToolCtx } from "./ports";

/**
 * The per-turn context block — the JSON ground truth that sits after the cached
 * persona breakpoint. These tests cover the two things it was silently dropping
 * (issue #180), both of which cost a whole tool round-trip before the model
 * could answer an ordinary question:
 *
 * - **`plan.balance`.** Without it the model cannot see `freeMin` (is there
 *   room for an hour?) or `projectMin` (how much of the day is already spoken
 *   for) without calling `get_day_plan`.
 * - **`nextStepTitle`.** `projectContextFor` in @pendi/engine already computes
 *   it; the block ignored the helper and rebuilt a thinner shape from
 *   `projects.list()`, so "what's next on the launch?" needed `list_projects`
 *   first. Keeping the next step beside its parent is also what
 *   WELLBEING_EVIDENCE §4.10 asks for — a sub-task severed from its purpose is
 *   the one that gets delayed forever.
 */

const PROFILE = {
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
} as unknown as OnboardingProfile;

const BALANCE = {
  sleepMin: 480,
  obligatedMin: 540,
  personalMin: 180,
  freeMin: 240,
  projectMin: 90,
};

const PROJECT = {
  id: "p1",
  title: "Launch the shop",
  status: "active",
  targetDate: "2026-09-01",
  nature: ["obligation"],
  log: [],
  createdAt: "2026-01-01T00:00:00.000Z",
};

const STEPS = [
  {
    id: "s1",
    projectId: "p1",
    title: "Write the copy",
    status: "done",
    dependsOn: [],
    loggedMin: 60,
    order: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "s2",
    projectId: "p1",
    title: "Photograph the products",
    status: "todo",
    dependsOn: ["s1"],
    estimateMin: 240,
    loggedMin: 0,
    order: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

function fakeCtx(over: { steps?: unknown[] } = {}) {
  const listSteps = vi.fn(async () => over.steps ?? STEPS);
  const ctx = {
    userId: "u1",
    profile: PROFILE,
    plans: {
      generateForDate: vi.fn(async () => ({
        date: "2026-07-21",
        blocks: [
          {
            uid: "b1",
            title: "Deep work",
            start: "2026-07-21T09:00:00.000Z",
            end: "2026-07-21T11:00:00.000Z",
            kind: "focus",
          },
        ],
        balance: BALANCE,
        conflictNotes: [],
      })),
    },
    releases: { forUser: vi.fn(async () => []) },
    todos: { listByUser: vi.fn(async () => []) },
    trackedMedia: { listByUser: vi.fn(async () => []) },
    pursuits: { list: vi.fn(async () => []) },
    rhythms: { listByUser: vi.fn(async () => []) },
    projects: {
      list: vi.fn(async () => [
        {
          project: PROJECT,
          stepsTotal: 2,
          stepsDone: 1,
          remainingMin: 240,
          health: "on-track",
          projectedFinish: "2026-08-14",
        },
      ]),
      listSteps,
    },
  } as unknown as ToolCtx;
  return { ctx, listSteps };
}

async function block(over?: { steps?: unknown[] }) {
  const { ctx, listSteps } = fakeCtx(over);
  const json = JSON.parse(
    await buildContextBlock(ctx, {
      localTime: "2026-07-21 08:30",
      weekday: "TU",
      timezone: "Europe/Berlin",
    }),
  );
  return { json, listSteps };
}

describe("the per-turn context block", () => {
  it("carries the day's balance, so free and project minutes need no round-trip", async () => {
    const { json } = await block();
    expect(json.todayPlan.balance).toEqual(BALANCE);
    expect(json.todayPlan.balance.freeMin).toBe(240);
    expect(json.todayPlan.balance.projectMin).toBe(90);
  });

  it("names the next step, from the engine's own helper", async () => {
    const { json, listSteps } = await block();
    expect(listSteps).toHaveBeenCalledWith("u1");
    expect(json.projects).toHaveLength(1);
    // s1 is done and s2 depends on it, so s2 is the first unblocked step.
    expect(json.projects[0].nextStepTitle).toBe("Photograph the products");
    expect(json.projects[0].title).toBe("Launch the shop");
  });

  it("keeps the forecast fields the engine entry has no room for", async () => {
    const { json } = await block();
    // `projectContextFor` computes health/remaining/steps but not the fill's
    // projected finish — merging it back by id is what stops the switch from
    // losing information the block already showed.
    expect(json.projects[0].projectedFinish).toBe("2026-08-14");
    expect(json.projects[0].stepsDone).toBe(1);
    expect(json.projects[0].stepsTotal).toBe(2);
  });

  it("stays quiet about projects when there are no steps to speak of", async () => {
    const { json } = await block({ steps: [] });
    // A project with no steps still appears (it is active and has a date) —
    // what must NOT happen is a fabricated next step.
    expect(json.projects[0].nextStepTitle).toBeUndefined();
  });
});
