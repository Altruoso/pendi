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
 *   for) without calling `get_day_plan`. Narrowed to exactly those two:
 *   `DayBalance` also carries `leisureMin` and `practice[]`, which are
 *   per-activity counters over enjoyable activity and therefore the thing
 *   docs/WELLBEING_EVIDENCE.md §4.1 forbids Pendi from putting in front of
 *   itself by default.
 * - **`nextStepTitle`.** `projectContextFor` in @pendi/engine already computes
 *   it; the block ignored the helper and rebuilt a thinner shape from
 *   `projects.list()`, so "what's next on the launch?" needed `list_projects`
 *   first. Keeping the next step beside its parent is also what issue #180 §5
 *   asks for ("Keep the parent visible next to the sub-goal"), on the reasoning
 *   in docs/WELLBEING_EVIDENCE.md §0.0's corollary and §1 — a sub-task severed
 *   from its purpose is the one that gets delayed forever.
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
  // The two the model must never be handed by default (§4.1).
  leisureMin: 40,
  practice: [{ label: "Piano", minutes: 90 }],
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

function fakeCtx(over: { steps?: unknown[]; list?: unknown[] } = {}) {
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
      list: vi.fn(
        async () =>
          over.list ?? [
            {
              project: PROJECT,
              stepsTotal: 2,
              stepsDone: 1,
              remainingMin: 240,
              health: "on-track",
              projectedFinish: "2026-08-14",
            },
          ],
      ),
      listSteps,
    },
  } as unknown as ToolCtx;
  return { ctx, listSteps };
}

async function block(over?: { steps?: unknown[]; list?: unknown[] }) {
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
  it("carries free and project minutes, so neither needs a round-trip", async () => {
    const { json } = await block();
    expect(json.todayPlan.balance).toEqual({ freeMin: 240, projectMin: 90 });
  });

  it("never hands the model a leisure or per-practice counter", async () => {
    const { json } = await block();
    // §4.1 constrains what Pendi puts in front of ITSELF unprompted. A counter
    // on enjoyable activity, standing in context every turn with nothing in the
    // persona to stop it being read aloud, is that by definition.
    expect(json.todayPlan.balance.leisureMin).toBeUndefined();
    expect(json.todayPlan.balance.practice).toBeUndefined();
    expect(JSON.stringify(json)).not.toContain("Piano");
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

  it("reports a SHARED project's real vitals, not the zeroes its invisible steps imply", async () => {
    // The regression this exists to catch. `list()` includes projects shared
    // WITH the person; their steps live under the OWNER's user id, so the
    // owner-scoped `listSteps()` returns none of them. Deriving vitals from the
    // steps we can see turns "behind, 15 hours left" into "on track, nothing
    // remaining" — worse than the round-trip the change was meant to save.
    const { json } = await block({
      steps: [],
      list: [
        {
          project: { ...PROJECT, title: "The shared launch" },
          stepsTotal: 7,
          stepsDone: 2,
          remainingMin: 900,
          health: "behind",
          projectedFinish: "2026-10-02",
        },
      ],
    });
    expect(json.projects[0]).toMatchObject({
      title: "The shared launch",
      health: "behind",
      stepsDone: 2,
      stepsTotal: 7,
      remainingMin: 900,
      projectedFinish: "2026-10-02",
    });
    // And it does not invent a next step it cannot see.
    expect(json.projects[0].nextStepTitle).toBeUndefined();
  });

  it("drops a project that is no longer active", async () => {
    const { json } = await block({
      list: [
        {
          project: { ...PROJECT, status: "shelved" },
          stepsTotal: 2,
          stepsDone: 1,
          remainingMin: 240,
          health: "on-track",
        },
      ],
    });
    expect(json.projects).toBeUndefined();
  });
});
