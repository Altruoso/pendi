// `/project` — one step a page, the verbs that surface offers, and the amount
// that lives on the label rather than in the button.
//
// The property most worth guarding is the last one: a button carries only the
// two ids and the verb, so an old button logs whatever today's constant is —
// which is the number today's label says. A payload carrying its own amount
// would let a button drawn last week write a figure nobody was shown.

import { describe, expect, it, vi } from "vitest";
import { PendiApiError } from "@pendi/client";
import type { ProjectDetail, ProjectListItem, ProjectStep } from "@pendi/types";
import { dispatchAction } from "../actions";
import { decodeAction, encodeAction, pageCursorBudget } from "../actions/codec";
import { CONSERVATIVE_LIMITS, DISCORD_LIMITS } from "../limits";
import { degrade } from "../replies";
import type { Reply, ReplyCapabilities } from "../replies";
import {
  fakeClient,
  fakeCtx,
  BUTTON_CAPS,
  RICH_CAPS,
  TEXT_CAPS,
} from "../testing/fakes";
import { dispatchCommand } from "./index";
import {
  QUICK_LOG_MIN,
  cursorFor,
  parseProjectCursor,
} from "./project.command";

const CARD_CAPS: ReplyCapabilities = {
  ...RICH_CAPS,
  maxButtons: DISCORD_LIMITS.buttons,
  limits: DISCORD_LIMITS,
};

/** Record ids the size this codebase really mints: bare keys, no table prefix
 *  (every repository read projects `meta::id(id) AS id`). Budget assertions are
 *  only worth anything against realistic lengths — an invented longer one makes
 *  a passing test look like more headroom than it measured. */
const REAL_ID = "8x2k9qw4r7t1y6u3i0op";
const OTHER_ID = "3f5g7h9j1k4l6z8x0c2v";

function listItem(over: Record<string, unknown> = {}): ProjectListItem {
  return {
    project: {
      id: "project:1",
      title: "Kitchen",
      status: "active",
      nature: ["obligation"],
      log: [],
      createdAt: "2026-08-01T00:00:00.000Z",
    },
    stepsTotal: 2,
    stepsDone: 0,
    remainingMin: 120,
    health: "on-track",
    ...over,
  } as ProjectListItem;
}

function step(over: Partial<ProjectStep> = {}): ProjectStep {
  return {
    id: "step:1",
    projectId: "project:1",
    title: "Tile the floor",
    order: 0,
    dependsOn: [],
    status: "todo",
    loggedMin: 0,
    createdAt: "2026-08-01T00:00:00.000Z",
    ...over,
  } as ProjectStep;
}

function detail(steps: ProjectStep[], plans: unknown[] = []): ProjectDetail {
  return {
    project: listItem().project,
    steps,
    schedule: {
      projectId: "project:1",
      steps: plans,
      totalRemainingMin: 120,
      bufferDays: 0,
      bufferConsumedPct: 0,
      chainCompletePct: 0,
      health: "on-track",
      notes: [],
    },
  } as ProjectDetail;
}

function run(
  sub: string,
  args: Record<string, unknown>,
  api: Record<string, unknown>,
  caps: ReplyCapabilities = CARD_CAPS,
): Promise<Reply> {
  return dispatchCommand(
    fakeCtx({ caps, api: fakeClient(api as never) }),
    "project",
    sub,
    args,
  );
}

describe("the step carousel", () => {
  it("holds one step, with both verbs belonging to it", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () =>
          detail([
            step({ id: "step:1" }),
            step({ id: "step:2", title: "Paint", order: 1 }),
          ]),
      },
    );
    expect(reply.card?.title).toBe("Tile the floor");
    expect(reply.actions?.map((a) => a.action)).toEqual([
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "log",
      },
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "done",
      },
    ]);
    expect(reply.paging?.pageCount).toBe(2);
  });

  it("says on the button what the tap will write", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([step()]),
      },
    );
    expect(reply.actions?.[0].label).toContain(`Log ${QUICK_LOG_MIN}m`);
    expect(reply.actions?.[0].textFallback).toContain(
      `minutes:${QUICK_LOG_MIN}`,
    );
  });

  it("is a row of a list, so a rich card never wears the list's heading", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([step()]),
      },
    );
    expect(reply.card?.role).toBe("entry");
  });

  it("skips finished steps and says so when they all are", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([step({ status: "done" })]),
      },
    );
    expect(reply.text).toContain("Every step");
    expect(reply.actions).toBeUndefined();
  });

  it("points at the app when a project has no steps yet", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([]),
      },
    );
    expect(reply.text).toContain("Pendi app");
  });

  it("notes a step waiting on an earlier one, without dressing it as a problem", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () =>
          detail(
            [step()],
            [
              {
                stepId: "step:1",
                effortMin: 60,
                remainingMin: 60,
                critical: false,
                blocked: true,
                sessions: [],
              },
            ],
          ),
      },
    );
    const values = (reply.card?.fields ?? []).map((f) => f.value);
    expect(values).toContain("Waiting on an earlier step");
  });

  it("keeps the page controls and turns a lost verb into a line it can't lose", async () => {
    // Three buttons total, two reserved for paging, so only one verb survives —
    // and the other has to still be reachable.
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () =>
          detail([
            step({ id: "step:1" }),
            step({ id: "step:2", title: "Paint", order: 1 }),
          ]),
      },
      BUTTON_CAPS,
    );
    expect(reply.actions).toHaveLength(1);
    expect(reply.paging).toBeDefined();
    expect(reply.text).toContain("done:true");
  });
});

describe("opening a project", () => {
  it("offers page one of a project's steps, without a second way to ask", async () => {
    // The select row IS a page turn — see the file header for why there is no
    // fifth action kind saying the same thing.
    const reply = await run(
      "list",
      {},
      { getProjects: async () => [listItem()] },
    );
    expect(reply.choices?.options[0].action).toEqual({
      kind: "page.turn",
      cursor: "pj:project:1",
      page: 1,
    });
  });

  it("leaves shelved and finished projects off the shelf", async () => {
    const reply = await run(
      "list",
      {},
      {
        getProjects: async () => [
          listItem({
            project: { ...listItem().project, id: "project:2", status: "done" },
          }),
        ],
      },
    );
    expect(reply.text).toContain("No projects yet");
  });

  it("counts its own shelf in English", async () => {
    // A single ternary inside the sentence renders "Your projects — 1 one",
    // and one project is the commonest shelf there is.
    const one = await run(
      "list",
      {},
      { getProjects: async () => [listItem()] },
    );
    expect(one.text).toContain("just the one:");
    const two = await run(
      "list",
      {},
      {
        getProjects: async () => [
          listItem(),
          listItem({
            project: {
              ...listItem().project,
              id: "project:2",
              title: "Garden",
            },
          }),
        ],
      },
    );
    expect(two.text).toContain("2 of them:");
  });

  it("reports steps done rather than a verdict on the week", async () => {
    // Pendi computes a `health` ("at-risk", "behind") and this deliberately
    // does not print it — a count is a fact, "behind" is a judgement.
    const reply = await run(
      "list",
      {},
      {
        getProjects: async () => [listItem({ stepsDone: 1, health: "behind" })],
      },
    );
    expect(reply.text).toContain("1 of 2 steps done");
    expect(reply.text).not.toContain("behind");
  });
});

describe("logging", () => {
  it("re-reads before writing, so a step finished elsewhere is acknowledged", async () => {
    const logProjectStep = vi.fn(async () => detail([step()]));
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          getProject: async () => detail([step({ status: "done" })]),
          logProjectStep,
        } as never),
      }),
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "done",
      },
    );
    expect(logProjectStep).not.toHaveBeenCalled();
    expect(reply.text).toContain("already done");
  });

  it("writes today's constant, not one remembered in the payload", async () => {
    const logProjectStep = vi.fn(async () =>
      detail([step({ loggedMin: QUICK_LOG_MIN })]),
    );
    await dispatchAction(
      fakeCtx({
        api: fakeClient({
          getProject: async () => detail([step()]),
          logProjectStep,
        } as never),
      }),
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "log",
      },
    );
    expect(logProjectStep).toHaveBeenCalledWith("project:1", "step:1", {
      deltaMin: QUICK_LOG_MIN,
    });
  });

  it("answers a step that has gone rather than writing into nothing", async () => {
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({ getProject: async () => detail([]) } as never),
      }),
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "log",
      },
    );
    expect(reply.text).toContain("isn't there any more");
  });

  it("passes done through as given, and accepts false on its own", async () => {
    // `done` is a TRI-STATE. Read as "true or nothing", `done:false` alone was
    // rejected outright — while the endpoint takes it and unsets the completion
    // stamp, treating reopening a step as a first-class act.
    const logProjectStep = vi.fn(async () => detail([step()]));
    await run(
      "log",
      { project: "kitchen", step: "tile", done: false },
      {
        getProjects: async () => [listItem()],
        getProject: async () =>
          detail([
            step({ status: "done", completedAt: "2026-08-10T00:00:00.000Z" }),
          ]),
        logProjectStep,
      },
    );
    expect(logProjectStep).toHaveBeenCalledWith("project:1", "step:1", {
      done: false,
    });
  });

  it("never drops a correction that arrived beside an amount", async () => {
    // The worse half of the same bug: `minutes:10 done:false` logged the ten
    // minutes and silently discarded the correction, so the person was told
    // something happened and the thing they came to fix did not.
    const logProjectStep = vi.fn(async () => detail([step()]));
    await run(
      "log",
      { project: "kitchen", step: "tile", minutes: 10, done: false },
      {
        getProjects: async () => [listItem()],
        getProject: async () =>
          detail([
            step({ status: "done", completedAt: "2026-08-10T00:00:00.000Z" }),
          ]),
        logProjectStep,
      },
    );
    expect(logProjectStep).toHaveBeenCalledWith("project:1", "step:1", {
      deltaMin: 10,
      done: false,
    });
  });

  it("offers the way back from a step it just finished", async () => {
    // "Mark done" is one press, has no confirm, and its effect is invisible the
    // moment it lands — the carousel filters finished steps out. A reply with
    // no affordance at all made that terminal.
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          getProject: async () => detail([step()]),
          logProjectStep: async () =>
            detail([
              step({ status: "done", completedAt: "2026-08-11T10:00:00.000Z" }),
            ]),
        } as never),
      }),
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "done",
      },
    );
    expect(reply.actions?.[0].action).toEqual({
      kind: "project.step",
      projectId: "project:1",
      stepId: "step:1",
      op: "reopen",
    });
    expect(reply.actions?.[0].textFallback).toContain("done:false");
  });

  it("reopens through the same door the button uses", async () => {
    const logProjectStep = vi.fn(async () => detail([step()]));
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          getProject: async () =>
            detail([
              step({ status: "done", completedAt: "2026-08-10T00:00:00.000Z" }),
            ]),
          logProjectStep,
        } as never),
      }),
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "reopen",
      },
    );
    expect(logProjectStep).toHaveBeenCalledWith("project:1", "step:1", {
      done: false,
    });
    expect(reply.text).toContain("back on the go");
  });

  const TWO_STEPS = () => ({
    getProjects: async () => [listItem()],
    getProject: async () =>
      detail([
        step({ id: "step:1", title: "Tile the floor" }),
        step({ id: "step:2", title: "Paint the walls" }),
      ]),
  });

  it("gives back the tap when the request IS a verb a button can carry", async () => {
    // `done:true` maps onto `op:"done"` exactly, so one press settles it. An
    // earlier revision sent this through retype lines on the grounds that "no
    // menu here can be honest" — true only of the amount-bearing branch, and
    // sending somebody back through Discord's slash UI to retype three options
    // when an honest tap was available is unhelpfulness dressed as rigour.
    const done = await run(
      "log",
      { project: "kitchen", step: "the", done: true },
      TWO_STEPS(),
    );
    expect(done.choices?.options.map((o) => o.action)).toEqual([
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:1",
        op: "done",
      },
      {
        kind: "project.step",
        projectId: "project:1",
        stepId: "step:2",
        op: "done",
      },
    ]);
    // The placeholder names what the tap DOES. It reused the shelf picker's
    // "Open a project" — the most prominent string on the control, promising
    // navigation over a menu that writes a completion.
    expect(done.choices?.placeholder).toBe("Mark one done");
    // Every row still names its own verb, and its typed door says the same.
    expect(done.choices?.options[0].description).toBe("Mark done");
    expect(done.choices?.options[0].textFallback).toContain("done:true");
    expect(done.choices?.options[0].textFallback).not.toContain("minutes");
  });

  it("carries a reopen through the picker just as exactly", async () => {
    const reopen = await run(
      "log",
      { project: "kitchen", step: "the", done: false },
      TWO_STEPS(),
    );
    expect(reopen.choices?.options[0].action).toEqual({
      kind: "project.step",
      projectId: "project:1",
      stepId: "step:1",
      op: "reopen",
    });
    expect(reopen.choices?.placeholder).toBe("Reopen one");
    expect(reopen.choices?.options[0].textFallback).toContain("done:false");
  });

  it("never puts the shelf picker's promise over a menu that writes", async () => {
    // The two pickers do genuinely different things — one navigates, one
    // mutates — so they must not share a placeholder.
    const shelf = await run(
      "list",
      {},
      { getProjects: async () => [listItem()] },
    );
    const steps = await run(
      "log",
      { project: "kitchen", step: "the", done: true },
      TWO_STEPS(),
    );
    expect(shelf.choices?.placeholder).toBe("Open a project");
    expect(steps.choices?.placeholder).not.toBe(shelf.choices?.placeholder);
  });

  it("falls back to retype lines the moment an amount is involved", async () => {
    // No action carries an amount, so a row would silently substitute the
    // button's own constant for the number that was typed.
    const ninety = await run(
      "log",
      { project: "kitchen", step: "the", minutes: 90 },
      TWO_STEPS(),
    );
    expect(ninety.choices).toBeUndefined();
    expect(ninety.text).toContain("minutes:90");
    expect(ninety.text).not.toContain("minutes:25");

    // Including when it arrives beside a verb the picker could otherwise carry.
    const both = await run(
      "log",
      { project: "kitchen", step: "the", minutes: 90, done: true },
      TWO_STEPS(),
    );
    expect(both.choices).toBeUndefined();
    expect(both.text).toContain("minutes:90 done:true");
  });

  it("answers a deleted project instead of throwing out of the button path", async () => {
    // The select row that opens a project, and every page control, land here.
    // An uncaught 404 leaves the pipeline to rethrow and the adapter to log,
    // so the person sees Discord's own "This interaction failed" and no words.
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          getProject: async () => {
            throw new PendiApiError(404, "no such project", {});
          },
        } as never),
      }),
      { kind: "page.turn", cursor: "pj:project:1", page: 1 },
    );
    expect(reply.text).toContain("isn't there any more");
  });

  it("refuses a typed log that says neither how long nor that it is finished", async () => {
    const logProjectStep = vi.fn(async () => detail([step()]));
    const reply = await run(
      "log",
      { project: "kitchen", step: "tile" },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([step()]),
        logProjectStep,
      },
    );
    expect(logProjectStep).not.toHaveBeenCalled();
    expect(reply.text).toContain("minutes:25");
  });

  it("does not read the same project twice in one turn", async () => {
    // The typed path resolves a step by name and therefore already holds the
    // detail; handing it to `applyStep` is what keeps this to three requests.
    const getProject = vi.fn(async () => detail([step()]));
    await run(
      "log",
      { project: "kitchen", step: "tile", minutes: 25 },
      {
        getProjects: async () => [listItem()],
        getProject,
        logProjectStep: async () => detail([step({ loggedMin: 25 })]),
      },
    );
    expect(getProject).toHaveBeenCalledTimes(1);
  });

  it("takes an amount of its own from the typed door", async () => {
    const logProjectStep = vi.fn(async () => detail([step({ loggedMin: 90 })]));
    await run(
      "log",
      { project: "kitchen", step: "tile", minutes: 90 },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([step()]),
        logProjectStep,
      },
    );
    expect(logProjectStep).toHaveBeenCalledWith("project:1", "step:1", {
      deltaMin: 90,
    });
  });
});

describe("the cursor", () => {
  it("takes its tail whole, whatever the id turns out to look like", () => {
    // Ids reaching this package are BARE keys — repositories project
    // `meta::id(id) AS id` — so there is no colon in one today. The property is
    // asserted against both shapes anyway: paging.ts splits on the FIRST colon
    // only, and a parser that split again would be what broke a prefixed id.
    expect(parseProjectCursor(REAL_ID)).toBe(REAL_ID);
    expect(parseProjectCursor(`project:${REAL_ID}`)).toBe(`project:${REAL_ID}`);
    expect(parseProjectCursor("")).toBeNull();
    expect(parseProjectCursor("   ")).toBeNull();
  });

  it("fits inline at a real key's length", async () => {
    // Measured off the generator rather than re-spelled, so a page button
    // encodes inline and keeps working rather than spilling into the pending
    // store to expire on a TTL.
    expect(cursorFor(REAL_ID).length).toBeLessThanOrEqual(
      pageCursorBudget(CONSERVATIVE_LIMITS.actionIdChars),
    );
  });

  it("turns a page back into the same carousel", async () => {
    const getProject = vi.fn(async () =>
      detail([step(), step({ id: "step:2", title: "Paint", order: 1 })]),
    );
    const reply = await dispatchAction(
      fakeCtx({ caps: CARD_CAPS, api: fakeClient({ getProject } as never) }),
      { kind: "page.turn", cursor: "pj:project:1", page: 2 },
    );
    expect(getProject).toHaveBeenCalledWith("project:1");
    expect(reply.card?.title).toBe("Paint");
  });
});

describe("the button id", () => {
  it("round-trips every verb inside even the conservative budget", () => {
    // Two real keys and a verb. An earlier revision used invented `table:<ulid>`
    // fixtures and had to reach for Discord's 96 to fit; at the length ids are
    // really minted this encodes inside the 64 a caller with no platform in
    // hand gets, so these buttons work anywhere.
    for (const op of ["log", "done", "reopen"] as const) {
      const action = {
        kind: "project.step" as const,
        projectId: REAL_ID,
        stepId: OTHER_ID,
        op,
      };
      const id = encodeAction(action, CONSERVATIVE_LIMITS.actionIdChars);
      expect(decodeAction(id)).toEqual(action);
    }
  });

  it("refuses a half-addressed step or an unknown verb", () => {
    // A step addressed by one id is a step we cannot find; an unknown verb is a
    // button from a build that had one we don't. Both are stale buttons.
    expect(decodeAction("1|project.step|project:1||log")).toBeNull();
    expect(decodeAction("1|project.step||step:1|log")).toBeNull();
    expect(decodeAction("1|project.step|project:1|step:1|delete")).toBeNull();
    expect(decodeAction("1|project.step|project:1|step:1|")).toBeNull();
  });
});

describe("the text tier", () => {
  it("keeps both verbs as lines somebody can type", async () => {
    const reply = await run(
      "open",
      { project: "kitchen" },
      {
        getProjects: async () => [listItem()],
        getProject: async () => detail([step()]),
      },
      TEXT_CAPS,
    );
    const folded = degrade(reply, TEXT_CAPS);
    expect(folded.actions).toBeUndefined();
    expect(folded.text).toContain("minutes:25");
    expect(folded.text).toContain("done:true");
  });
});
