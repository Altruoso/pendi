// The behaviours that make a button safe to press twice, a tap land on the
// right day, and a manual door stay the canonical one.

import { describe, expect, it, vi } from "vitest";
import type { Todo, Tracker } from "@pendi/types";
import { DISCORD_LIMITS } from "../limits";
import type { ReplyCapabilities } from "../replies";
import { RICH_CAPS, fakeClient, fakeCtx } from "../testing/fakes";
import type { BotCtx } from "../ctx";
import { completeTodo } from "./todo.command";
import { logTracker } from "./track.command";
import { markNextEpisode } from "./playlist.command";
import { resolveLeaf } from "./index";

function todo(over: Partial<Todo> = {}): Todo {
  return {
    id: "todo:1",
    title: "Buy oat milk",
    status: "open",
    createdAt: "2026-08-01T00:00:00.000Z",
    ...over,
  } as Todo;
}

function tracker(over: Partial<Tracker> = {}): Tracker {
  return {
    id: "tracker:1",
    name: "Water",
    unit: "glasses",
    source: "manual",
    createdAt: "2026-08-01T00:00:00.000Z",
    data: { counts: {} },
    ...over,
  } as Tracker;
}

function run(
  cmd: string,
  sub: string | undefined,
  api: object,
  args: unknown = {},
  caps?: ReplyCapabilities,
) {
  const found = resolveLeaf(cmd, sub);
  if (!found?.leaf.handler) throw new Error(`no ${cmd} ${sub}`);
  return found.leaf.handler(
    fakeCtx({ api: fakeClient(api as never), ...(caps ? { caps } : {}) }),
    args as Record<string, unknown>,
  );
}

describe("/todo — a button pressed twice", () => {
  it("re-reads before writing, and acknowledges an already-done to-do", async () => {
    const updateTodo = vi.fn();
    const ctx = fakeCtx({
      api: fakeClient({
        getTodos: async () => [todo({ status: "done" })],
        updateTodo,
      } as never),
    });

    const reply = await completeTodo(ctx, "todo:1");

    expect(updateTodo).not.toHaveBeenCalled();
    expect(reply.text).toContain("already done");
    expect(reply.text).toContain("nice");
  });

  it("completes an open to-do exactly once", async () => {
    const updateTodo = vi.fn(async () => todo({ status: "done" }));
    const ctx = fakeCtx({
      api: fakeClient({ getTodos: async () => [todo()], updateTodo } as never),
    });
    const reply = await completeTodo(ctx, "todo:1");
    expect(updateTodo).toHaveBeenCalledWith("todo:1", { status: "done" });
    expect(reply.text).toContain("Done");
  });

  it("answers warmly for a to-do that no longer exists", async () => {
    const ctx = fakeCtx({
      api: fakeClient({ getTodos: async () => [] } as never),
    });
    expect((await completeTodo(ctx, "todo:gone")).text).toContain(
      "couldn't find",
    );
  });
});

describe("/todo done — resolving a fragment", () => {
  it("finds a to-do by part of its title", async () => {
    const updateTodo = vi.fn(async () => todo({ status: "done" }));
    const reply = await run(
      "todo",
      "done",
      { getTodos: async () => [todo()], updateTodo },
      { title: "oat" },
    );
    expect(reply.text).toContain("Done");
  });

  it("asks rather than guessing when two things match", async () => {
    const updateTodo = vi.fn();
    const reply = await run(
      "todo",
      "done",
      {
        getTodos: async () => [
          todo({ id: "todo:1", title: "Buy oat milk" }),
          todo({ id: "todo:2", title: "Buy oat biscuits" }),
        ],
        updateTodo,
      },
      { title: "oat" },
    );
    // A confident wrong guess costs a correction plus the trust that the next
    // one lands. Asking costs a second.
    expect(updateTodo).not.toHaveBeenCalled();
    expect(reply.choices?.options).toHaveLength(2);
  });

  it("prefers an exact name over a longer sibling", async () => {
    const updateTodo = vi.fn(async () => todo({ status: "done" }));
    await run(
      "todo",
      "done",
      {
        getTodos: async () => [
          todo({ id: "todo:1", title: "Milk" }),
          todo({ id: "todo:2", title: "Milk bottles" }),
        ],
        updateTodo,
      },
      { title: "Milk" },
    );
    expect(updateTodo).toHaveBeenCalledWith("todo:1", { status: "done" });
  });

  it("notices something already ticked off rather than saying it never existed", async () => {
    const reply = await run(
      "todo",
      "done",
      { getTodos: async () => [todo({ status: "done" })] },
      { title: "oat" },
    );
    expect(reply.text).toContain("already done");
  });
});

describe("/todo list", () => {
  it("puts the most pressing first", async () => {
    const reply = await run("todo", "list", {
      getTodos: async () => [
        todo({ id: "a", title: "Low", priority: 3 }),
        todo({ id: "b", title: "Highest", priority: 0 }),
        todo({ id: "c", title: "Normal", priority: 2 }),
      ],
    });
    const order = ["Highest", "Normal", "Low"].map((t) =>
      reply.text.indexOf(t),
    );
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  it("caps the list and says how many are left, without nagging", async () => {
    const many = Array.from({ length: 14 }, (_, i) =>
      todo({ id: `todo:${i}`, title: `Task ${i}` }),
    );
    const reply = await run("todo", "list", { getTodos: async () => many });
    expect(reply.text).toContain("showing 10 of 14");
    expect(reply.text).toContain("and 4 more");
    // Beyond five, buttons become one select rather than a wall.
    expect(reply.actions).toBeUndefined();
    expect(reply.choices?.options).toHaveLength(10);
  });

  it("gives a button each for a handful", async () => {
    const reply = await run("todo", "list", {
      getTodos: async () => [todo({ id: "a" }), todo({ id: "b" })],
    });
    expect(reply.actions).toHaveLength(2);
    expect(reply.choices).toBeUndefined();
  });

  it("celebrates an empty list instead of prompting for more work", async () => {
    const reply = await run("todo", "list", { getTodos: async () => [] });
    expect(reply.text).toContain("Enjoy it");
  });

  it("names each Done button after the to-do it ticks off", async () => {
    const reply = await run("todo", "list", {
      getTodos: async () => [
        todo({ id: "todo:1", title: "Buy oat milk" }),
        todo({ id: "todo:2", title: "Buy oat biscuits" }),
      ],
    });
    const labels = (reply.actions ?? []).map((b) => b.label);
    expect(labels).toEqual([
      "Done ✓ · Buy oat milk",
      "Done ✓ · Buy oat biscuits",
    ]);
  });

  it("keeps two to-dos that differ only at the end apart in a tight label", async () => {
    // `degrade`'s clamp trims the tail, and the tail is where these differ —
    // which is how two Done buttons come to read identically.
    const reply = await run(
      "todo",
      "list",
      {
        getTodos: async () => [
          todo({ id: "todo:1", title: "Email the landlord about the boiler" }),
          todo({ id: "todo:2", title: "Email the landlord about the window" }),
        ],
      },
      {},
      { ...RICH_CAPS, limits: { ...DISCORD_LIMITS, labelChars: 28 } },
    );
    const labels = (reply.actions ?? []).map((b) => b.label);
    expect(labels[0]).not.toBe(labels[1]);
    for (const l of labels) expect(l.length).toBeLessThanOrEqual(28);
  });

  it("states a deadline without dramatising it", async () => {
    const reply = await run("todo", "list", {
      getTodos: async () => [todo({ deadline: "2020-01-01" })],
    });
    expect(reply.text).toContain("2020-01-01");
    for (const alarm of ["overdue", "late", "!", "⚠"]) {
      expect(reply.text.toLowerCase()).not.toContain(alarm);
    }
  });
});

describe("/track — the atomic tap", () => {
  it("sends a signed delta with the person's own day and offset", async () => {
    const logTrackerFn = vi.fn(async () => ({ date: "2026-08-11", value: 4 }));
    const ctx: BotCtx = fakeCtx({
      api: fakeClient({
        listTrackers: async () => [tracker()],
        logTracker: logTrackerFn,
      } as never),
    });

    const reply = await logTracker(ctx, "tracker:1", 1);

    expect(logTrackerFn).toHaveBeenCalledWith("tracker:1", {
      delta: 1,
      date: "2026-08-11",
      // Asia/Kolkata is -330 in getTimezoneOffset's convention, not +330.
      tz: -330,
    });
    expect(reply.text).toContain("Water: 4 glasses today");
  });

  it("refuses a derived tracker with an explanation, not an error", async () => {
    const logTrackerFn = vi.fn();
    const ctx = fakeCtx({
      api: fakeClient({
        listTrackers: async () => [tracker({ source: "derived" })],
        logTracker: logTrackerFn,
      } as never),
    });
    const reply = await logTracker(ctx, "tracker:1", 1);
    expect(logTrackerFn).not.toHaveBeenCalled();
    expect(reply.text).toContain("fills itself in from your activity");
  });

  it("tells somebody a named tracker computes itself rather than 'not found'", async () => {
    const reply = await run(
      "track",
      "log",
      {
        listTrackers: async () => [
          tracker({ name: "Steps", source: "derived" }),
        ],
      },
      { name: "steps" },
    );
    expect(reply.text).toContain("fills itself in");
  });

  it("reads today's counts from the person's own day", async () => {
    const reply = await run("track", "list", {
      listTrackers: async () => [
        tracker({ data: { counts: { "2026-08-11": 3, "2026-08-10": 9 } } }),
      ],
    });
    // The header says which day those counts are, and it is the only place the
    // words do — the card beside it names the date instead, deliberately, so a
    // message scrolled back to next week still reads correctly. Nothing pinned
    // the text half, so it could have named any other day over today's numbers.
    expect(reply.text.split("\n")[0]).toBe("Today so far:");
    expect(reply.text).toContain("Water: 3 glasses");
    expect(reply.text).not.toContain("9");
  });

  it("heads the counts with a card, and keeps the counts themselves in the words", async () => {
    const reply = await run("track", "list", {
      listTrackers: async () => [
        tracker({ data: { counts: { "2026-08-11": 3 } } }),
        tracker({
          id: "tracker:2",
          name: "Steps",
          unit: undefined,
          data: { counts: {} },
        }),
      ],
    });
    // Named by the DAY, so a message scrolled back to next week still says
    // which day it counted.
    expect(reply.card?.title).toBe("Your trackers — 2026-08-11");
    // No fields: `degrade` clamps them to `cardFields` with no overflow path,
    // so an eleventh tracker on a ten-row platform would simply vanish.
    expect(reply.card?.fields).toBeUndefined();
    expect(reply.text).toContain("Water: 3 glasses");
    expect(reply.text).toContain("Steps: 0");
  });

  it("names each +1 button after the tracker it moves", async () => {
    const reply = await run("track", "list", {
      listTrackers: async () => [
        tracker({ id: "tracker:1", name: "Water" }),
        tracker({ id: "tracker:2", name: "Walking" }),
      ],
    });
    const labels = (reply.actions ?? []).map((b) => b.label);
    expect(labels).toEqual(["+1 · Water", "+1 · Walking"]);
  });

  it("points at the app for creating trackers — the manual door stays canonical", async () => {
    const reply = await run("track", "list", { listTrackers: async () => [] });
    expect(reply.text).toContain("Pendi app");
    expect(reply.actions?.[0]).toMatchObject({ url: "https://pendi.test/app" });
  });
});

describe("/playlist — episodes", () => {
  const media = (over = {}) => ({
    id: "media:1",
    kind: "anime",
    provider: "p",
    externalId: "e",
    title: "Frieren",
    watchedEpisodes: [] as number[],
    addedAt: "2026-08-01T00:00:00.000Z",
    ...over,
  });

  it("derives the next episode from a fresh read, not from the button", async () => {
    const updateTrackedMedia = vi.fn(async () =>
      media({ watchedEpisodes: [1, 2, 3] }),
    );
    const ctx = fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => [media({ watchedEpisodes: [1, 2] })],
        updateTrackedMedia,
      } as never),
    });

    await markNextEpisode(ctx, "media:1");

    expect(updateTrackedMedia).toHaveBeenCalledWith("media:1", {
      watchedEpisodes: [1, 2, 3],
      // Stamped in the PERSON's zone: the client would otherwise use the bot
      // HOST's local day, filing the episode under the wrong date.
      captureDay: "2026-08-11",
    });
  });

  it("offers a gap left by watching out of order", async () => {
    const updateTrackedMedia = vi.fn(
      async (_id: string, _input: { watchedEpisodes?: number[] }) => media(),
    );
    const ctx = fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => [media({ watchedEpisodes: [1, 3, 4] })],
        updateTrackedMedia,
      } as never),
    });
    await markNextEpisode(ctx, "media:1");
    expect(updateTrackedMedia.mock.calls[0][1]).toMatchObject({
      watchedEpisodes: [1, 2, 3, 4],
    });
  });

  it("says you're caught up rather than inventing an episode", async () => {
    const updateTrackedMedia = vi.fn();
    const ctx = fakeCtx({
      api: fakeClient({
        getTrackedMedia: async () => [
          media({ watchedEpisodes: [1, 2], meta: { episodes: 2 } }),
        ],
        updateTrackedMedia,
      } as never),
    });
    const reply = await markNextEpisode(ctx, "media:1");
    expect(updateTrackedMedia).not.toHaveBeenCalled();
    expect(reply.text).toContain("caught up");
  });
});

describe("/day", () => {
  it("invites setup rather than erroring when there is no profile", async () => {
    const reply = await run("day", undefined, { getProfile: async () => null });
    expect(reply.text).toContain("doesn't know your rhythms yet");
    expect(reply.actions?.[0]).toMatchObject({ url: "https://pendi.test/app" });
  });

  it("asks for the deterministic plan, and only clips today by the clock", async () => {
    const generateDayPlan = vi.fn(
      async (
        _profile: unknown,
        _date: string,
        _opts?: { refine?: boolean; nowMin?: number },
      ) => ({
        date: "2026-08-11",
        intro: "",
        blocks: [],
        targetEvents: 7,
        energyCurve: [],
        conflictNotes: [],
        cutoffs: [],
      }),
    );
    const api = { getProfile: async () => ({ location: {} }), generateDayPlan };

    await run("day", undefined, api, {});
    // `refine: false` — a day is not an AI feature, and must cost no credits.
    expect(generateDayPlan.mock.calls[0][2]).toMatchObject({
      refine: false,
      nowMin: 600,
    });

    await run("day", undefined, api, { date: "2026-09-01" });
    // A future day has no "now" to clip against.
    expect(generateDayPlan.mock.calls[1][2]).not.toHaveProperty("nowMin");
  });

  it("renders block times in the person's zone", async () => {
    const reply = await run(
      "day",
      undefined,
      {
        getProfile: async () => ({ location: {} }),
        generateDayPlan: async () => ({
          date: "2026-08-11",
          intro: "A gentle one.",
          blocks: [
            {
              id: "b1",
              uid: "u1",
              title: "Deep work",
              start: "2026-08-11T03:30:00.000Z",
              end: "2026-08-11T05:00:00.000Z",
            },
          ],
          targetEvents: 7,
          energyCurve: [],
          conflictNotes: [],
          cutoffs: [],
        }),
      },
      {},
    );
    // 03:30Z is 09:00 in Asia/Kolkata.
    expect(reply.text).toContain("09:00–10:30  Deep work");
    // The schedule stays in the words. As fields it would be clamped to
    // `cardFields` with nowhere to overflow to, so a long day would lose its
    // last few blocks on any platform that supplies no limits.
    expect(reply.card?.fields).toBeUndefined();
    // The intro is the one thing the words don't carry, so the card does.
    expect(reply.card?.subtitle).toBe("A gentle one.");
  });

  it("keeps every block in the words, whatever a card's row limit turns out to be", async () => {
    // `degrade` clamps a card to `cardFields` — ten, on a platform that
    // supplies no limits. The text is what makes that a cosmetic clamp rather
    // than four appointments quietly missing.
    const blocks = Array.from({ length: 14 }, (_, i) => ({
      id: `b${i}`,
      uid: `u${i}`,
      title: `Block ${i}`,
      start: `2026-08-11T0${i % 10}:00:00.000Z`,
      end: `2026-08-11T0${i % 10}:30:00.000Z`,
    }));
    const reply = await run(
      "day",
      undefined,
      {
        getProfile: async () => ({ location: {} }),
        generateDayPlan: async () => ({
          date: "2026-08-11",
          intro: "",
          blocks,
          targetEvents: 7,
          energyCurve: [],
          conflictNotes: [],
          cutoffs: [],
        }),
      },
      {},
    );
    for (let i = 0; i < 14; i++) {
      expect(reply.text).toContain(`Block ${i}`);
    }
  });

  it("calls an empty day open, not wasted", async () => {
    const reply = await run(
      "day",
      undefined,
      {
        getProfile: async () => ({ location: {} }),
        generateDayPlan: async () => ({
          date: "2026-08-11",
          intro: "",
          blocks: [],
          targetEvents: 7,
          energyCurve: [],
          conflictNotes: [],
          cutoffs: [],
        }),
      },
      {},
    );
    expect(reply.text).toContain("An open day");
  });
});
