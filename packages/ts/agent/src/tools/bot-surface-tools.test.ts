import { describe, expect, it, vi } from "vitest";
import { COMMITTABLE_TOOLS } from "./index";
import { PortUnavailableError, type ToolCtx } from "./types";
import { logTrackerTool } from "./log-tracker.llm.tool";
import { startFocusTool } from "./start-focus.llm.tool";
import { stopFocusTool } from "./stop-focus.llm.tool";
import { getMutualAvailabilityTool } from "./get-mutual-availability.llm.tool";

/**
 * The four tools a chat platform reaches through the bot: the tracker tap, the
 * two live-timer doors, and the read that answers "when are we both free".
 *
 * What is pinned here is mostly what these tools must NOT do — write on a
 * preview pass, guess between two trackers with similar names, invent a free
 * window when somebody isn't sharing, or throw at a runtime that has no server
 * behind it. The confirm-gate half mirrors `confirm-gate.test.ts`: only the
 * ports each tool touches are populated, cast `as unknown as ToolCtx`.
 */

const TRACKERS = [
  {
    id: "t-water",
    name: "Water",
    unit: "glasses",
    source: "manual",
    data: { counts: { "2026-08-10": 3 } },
  },
  {
    id: "t-water-sparkling",
    name: "Water (sparkling)",
    source: "manual",
    data: { counts: {} },
  },
  {
    id: "t-screen",
    name: "Screen time",
    source: "derived",
    data: { counts: {} },
  },
];

const LIVE = {
  startedAt: "2026-08-10T09:00:00.000Z",
  workMin: 25,
  breakMin: 5,
  phase: "work",
  phaseStartedAt: "2026-08-10T09:00:00.000Z",
  phaseEndsAt: "2026-08-10T09:25:00.000Z",
  completedIntervals: 2,
  version: 4,
  updatedAt: "2026-08-10T09:00:00.000Z",
};

function fakeCtx(
  over: {
    focusLive?: unknown;
    focusUnavailable?: boolean;
    social?: boolean;
    availabilityThrows?: number;
    friends?: Array<{ id: string; name: string }>;
  } = {},
) {
  const trackerLog = vi.fn(
    async (_u: string, _id: string, req: { delta: number; date?: string }) => ({
      date: req.date ?? "2026-08-10",
      value: Math.max(0, 3 + req.delta),
    }),
  );
  const focusStart = vi.fn(async () => LIVE);
  const focusStop = vi.fn(async () => ({
    recorded: {
      id: "fs1",
      startedAt: LIVE.startedAt,
      workMin: 25,
      breakMin: 5,
      completedIntervals: 2,
    },
  }));
  const mutualAvailability = vi.fn(async () => {
    if (over.availabilityThrows) {
      throw Object.assign(new Error("nope"), {
        status: over.availabilityThrows,
      });
    }
    return [{ date: "2026-08-11", start: "18:00", end: "19:30" }];
  });
  const listFriends = vi.fn(
    async () => over.friends ?? [{ id: "u2", name: "Sam" }],
  );
  const unavailable = () => {
    throw new PortUnavailableError();
  };
  const ctx = {
    userId: "u1",
    profile: { name: "Sam" },
    // A fixed wall clock, so "today" in a preview is not the day the suite runs.
    clock: {
      localTime: "2026-08-10 21:00",
      weekday: "Monday",
      timezone: "Europe/Berlin",
    },
    trackers: {
      list: vi.fn(async () => TRACKERS),
      log: trackerLog,
    },
    focus: {
      get: vi.fn(async () =>
        over.focusLive === undefined ? LIVE : over.focusLive,
      ),
      start: over.focusUnavailable ? unavailable : focusStart,
      stop: over.focusUnavailable ? unavailable : focusStop,
    },
    ...(over.social === false
      ? {}
      : { social: { listFriends, mutualAvailability } }),
  } as unknown as ToolCtx;
  return { ctx, trackerLog, focusStart, focusStop, mutualAvailability };
}

describe("gate classification — which of these may re-run from a Confirm", () => {
  it("puts the three writers in COMMITTABLE_TOOLS", () => {
    expect(COMMITTABLE_TOOLS.has("log_tracker")).toBe(true);
    expect(COMMITTABLE_TOOLS.has("start_focus")).toBe(true);
    expect(COMMITTABLE_TOOLS.has("stop_focus")).toBe(true);
  });

  it("keeps the read OUT of it, so the commit endpoint cannot invoke it", () => {
    expect(COMMITTABLE_TOOLS.has("get_mutual_availability")).toBe(false);
  });

  it("has no confirm/apply property on the read's declaration", () => {
    const props = (
      getMutualAvailabilityTool.declaration.input_schema as {
        properties?: Record<string, unknown>;
      }
    ).properties;
    expect(props).not.toHaveProperty("confirm");
    expect(props).not.toHaveProperty("apply");
  });
});

describe("log_tracker — the tap", () => {
  it("previews the arithmetic without writing when confirm is unset", async () => {
    const { ctx, trackerLog } = fakeCtx();
    const out = await logTrackerTool.run(ctx, { name: "Water", delta: 1 });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({
      kind: "preview",
      action: "update",
      anchor: "tracker",
    });
    expect(trackerLog).not.toHaveBeenCalled();
    // The card shows where the day lands, not just what changed.
    expect(JSON.stringify(out.card)).toContain("3 glasses → 4 glasses");
  });

  it("commits against the resolved tracker when confirm:true", async () => {
    const { ctx, trackerLog } = fakeCtx();
    const out = await logTrackerTool.run(ctx, {
      name: "Water",
      delta: 1,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: true, id: "t-water", value: 4 });
    expect(trackerLog).toHaveBeenCalledWith("u1", "t-water", {
      delta: 1,
      date: "2026-08-10",
    });
    expect(out.card).toMatchObject({ kind: "anchor" });
  });

  it("sends the day it previewed, so a held confirm can't drift past midnight", async () => {
    const { ctx, trackerLog } = fakeCtx();
    await logTrackerTool.run(ctx, { name: "Water", delta: 1, confirm: true });
    // The clock says the 10th locally; the write must name that day explicitly
    // rather than leaving the server to re-derive it.
    expect(trackerLog.mock.calls[0]?.[2]).toHaveProperty("date", "2026-08-10");
  });

  it("prefers an exact name over a substring, so 'Water' is not ambiguous", async () => {
    const { ctx, trackerLog } = fakeCtx();
    const out = await logTrackerTool.run(ctx, {
      name: "Water",
      delta: 1,
      confirm: true,
    });
    expect(out.result).toMatchObject({ id: "t-water" });
    expect(trackerLog).toHaveBeenCalledOnce();
  });

  it("asks rather than guesses when a partial name matches two", async () => {
    const { ctx, trackerLog } = fakeCtx();
    const out = await logTrackerTool.run(ctx, {
      name: "wat",
      delta: 1,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "ambiguous" });
    expect(out.summary).toContain("Water");
    expect(out.summary).toContain("Water (sparkling)");
    expect(trackerLog).not.toHaveBeenCalled();
  });

  it("refuses a derived tracker in words, and writes nothing", async () => {
    const { ctx, trackerLog } = fakeCtx();
    const out = await logTrackerTool.run(ctx, {
      name: "Screen time",
      delta: 1,
      confirm: true,
    });
    expect(out.result).toMatchObject({ ok: false, reason: "not-manual" });
    expect(trackerLog).not.toHaveBeenCalled();
  });

  it("floors the previewed result at zero on an undo", async () => {
    const { ctx } = fakeCtx();
    const out = await logTrackerTool.run(ctx, { name: "Water", delta: -10 });
    expect(JSON.stringify(out.card)).toContain("3 glasses → 0 glasses");
  });
});

describe("start_focus / stop_focus — the live timer", () => {
  it("previews a start without touching the port", async () => {
    const { ctx, focusStart } = fakeCtx();
    const out = await startFocusTool.run(ctx, { workMin: 45 });
    expect(out.result).toMatchObject({
      ok: false,
      status: "needs_confirmation",
    });
    expect(out.card).toMatchObject({ kind: "preview" });
    expect(focusStart).not.toHaveBeenCalled();
  });

  it("starts with the defaults the request did not name", async () => {
    const { ctx, focusStart } = fakeCtx();
    const out = await startFocusTool.run(ctx, { confirm: true });
    expect(out.result).toMatchObject({ ok: true });
    expect(focusStart).toHaveBeenCalledWith("u1", {
      workMin: 25,
      breakMin: 5,
      todoId: undefined,
      blockUid: undefined,
      replace: false,
    });
  });

  it("previews a stop without stopping, and stops on confirm", async () => {
    const preview = fakeCtx();
    const first = await stopFocusTool.run(preview.ctx, {});
    expect(first.result).toMatchObject({ status: "needs_confirmation" });
    expect(preview.focusStop).not.toHaveBeenCalled();

    const commit = fakeCtx();
    const out = await stopFocusTool.run(commit.ctx, { confirm: true });
    expect(out.result).toMatchObject({ ok: true });
    // The version it stops against is the one it just read — the CAS token,
    // never a guess.
    expect(commit.focusStop).toHaveBeenCalledWith("u1", {
      version: 4,
      outcome: "finish",
    });
  });

  it("says so plainly when no timer is running, and stops nothing", async () => {
    const { ctx, focusStop } = fakeCtx({ focusLive: null });
    const out = await stopFocusTool.run(ctx, { confirm: true });
    expect(out.result).toMatchObject({ ok: false, reason: "not-running" });
    expect(focusStop).not.toHaveBeenCalled();
  });

  it("anchors its cards to focus, not the settings pane", async () => {
    const preview = fakeCtx();
    const p = await startFocusTool.run(preview.ctx, {});
    expect(p.card).toMatchObject({ anchor: "focus" });
    const commit = fakeCtx();
    const c = await startFocusTool.run(commit.ctx, { confirm: true });
    expect(c.card).toMatchObject({ anchor: "focus" });
  });

  it("hands the run's identity to BOTH confirm routes", async () => {
    const { ctx } = fakeCtx();
    const out = await stopFocusTool.run(ctx, {});
    // The spoken route: the model reads it off the result and echoes it.
    expect(out.result).toMatchObject({ startedAt: LIVE.startedAt });
    // The button route: the loop freezes it into the card's commit input, which
    // the per-card Confirm replays verbatim. Neither covers the other.
    expect(out.commitInput).toEqual({ startedAt: LIVE.startedAt });
  });

  it("offers no commit input once it is actually committing", async () => {
    const { ctx } = fakeCtx();
    const out = await stopFocusTool.run(ctx, {
      confirm: true,
      startedAt: LIVE.startedAt,
    });
    expect(out.commitInput).toBeUndefined();
  });

  it("refuses to stop a DIFFERENT run than the one previewed", async () => {
    // The timer wrapped up and a new one began while the Confirm sat there. A
    // fresh row restarts at version 1, so the CAS cannot catch this.
    const { ctx, focusStop } = fakeCtx();
    const out = await stopFocusTool.run(ctx, {
      confirm: true,
      startedAt: "2026-08-09T07:00:00.000Z",
    });
    expect(out.result).toMatchObject({ ok: false, reason: "different-timer" });
    expect(focusStop).not.toHaveBeenCalled();
  });

  it("stops normally when the echoed identity matches", async () => {
    const { ctx, focusStop } = fakeCtx();
    const out = await stopFocusTool.run(ctx, {
      confirm: true,
      startedAt: LIVE.startedAt,
    });
    expect(out.result).toMatchObject({ ok: true });
    expect(focusStop).toHaveBeenCalled();
  });

  it("cards a removal only for an abandon, never a short finish", async () => {
    // Nothing was removed by a finish too short to record — dressing it as a
    // removal reads like the run was deleted for being insufficient.
    const short = fakeCtx();
    (short.ctx.focus as { stop: unknown }).stop = async () => ({});
    const finished = await stopFocusTool.run(short.ctx, { confirm: true });
    expect(finished.card).toBeUndefined();

    const abandoned = fakeCtx();
    (abandoned.ctx.focus as { stop: unknown }).stop = async () => ({});
    const out = await stopFocusTool.run(abandoned.ctx, {
      confirm: true,
      outcome: "abandon",
    });
    expect(out.card).toMatchObject({ kind: "removed", anchor: "focus" });
  });

  it("speaks the already-running conflict instead of letting a 409 escape", async () => {
    for (const thrown of [
      Object.assign(new Error("conflict"), { code: "FOCUS_ALREADY_ACTIVE" }),
      Object.assign(new Error("conflict"), {
        response: { code: "FOCUS_ALREADY_ACTIVE" },
      }),
    ]) {
      const { ctx } = fakeCtx();
      (ctx.focus as { start: unknown }).start = () => {
        throw thrown;
      };
      const out = await startFocusTool.run(ctx, { confirm: true });
      expect(out.result).toMatchObject({
        ok: false,
        reason: "already-running",
      });
      expect(out.summary).toMatch(/replace/i);
    }
  });

  it("answers in words on a runtime with no server, never a throw", async () => {
    const { ctx } = fakeCtx({ focusUnavailable: true });
    const started = await startFocusTool.run(ctx, { confirm: true });
    expect(started.result).toMatchObject({ ok: false, reason: "needs-server" });
    const stopped = await stopFocusTool.run(ctx, { confirm: true });
    expect(stopped.result).toMatchObject({ ok: false, reason: "needs-server" });
  });

  it("lets an unrecognised failure through rather than calling it offline", async () => {
    const { ctx } = fakeCtx();
    (ctx.focus as { start: unknown }).start = () => {
      throw new Error("surreal is having a moment");
    };
    await expect(startFocusTool.run(ctx, { confirm: true })).rejects.toThrow(
      "surreal is having a moment",
    );
  });
});

describe("get_mutual_availability — the read", () => {
  it("returns the windows for a named friend", async () => {
    const { ctx, mutualAvailability } = fakeCtx();
    const out = await getMutualAvailabilityTool.run(ctx, {
      friendName: "Sam",
    });
    expect(out.result).toMatchObject({ ok: true, friend: "Sam" });
    expect(mutualAvailability).toHaveBeenCalledWith("u1", "u2", 7);
  });

  it("asks which friend when a name matches two", async () => {
    const { ctx, mutualAvailability } = fakeCtx({
      friends: [
        { id: "u2", name: "Sam Carter" },
        { id: "u3", name: "Sam Diaz" },
      ],
    });
    const out = await getMutualAvailabilityTool.run(ctx, { friendName: "Sam" });
    expect(out.result).toMatchObject({ ok: false, reason: "ambiguous" });
    expect(mutualAvailability).not.toHaveBeenCalled();
  });

  it("reports a REFUSAL to share as a real answer, not an invented window", async () => {
    const { ctx } = fakeCtx({ availabilityThrows: 403 });
    const out = await getMutualAvailabilityTool.run(ctx, { friendName: "Sam" });
    expect(out.result).toMatchObject({ ok: false, reason: "not-shared" });
    expect(JSON.stringify(out)).not.toMatch(/\d\d:\d\d/);
  });

  it("never dresses OUR outage as a statement about them", async () => {
    // "Sam isn't sharing their free time" is a claim about a third party the
    // user may well repeat to Sam. A dead database does not get to make it.
    const { ctx } = fakeCtx({ availabilityThrows: 500 });
    await expect(
      getMutualAvailabilityTool.run(ctx, { friendName: "Sam" }),
    ).rejects.toThrow();
  });

  it("phrases the summary from the window actually searched", async () => {
    const { ctx } = fakeCtx({ friends: [{ id: "u2", name: "Sam" }] });
    const out = await getMutualAvailabilityTool.run(ctx, {
      friendName: "Sam",
      days: 3,
    });
    expect(out.summary).toContain("next 3 days");
    expect(out.result).toMatchObject({ days: 3 });
  });

  it("refuses a reach neither server door would honour", async () => {
    const { ctx } = fakeCtx();
    await expect(
      getMutualAvailabilityTool.run(ctx, { friendName: "Sam", days: 30 }),
    ).rejects.toThrow();
    const props = (
      getMutualAvailabilityTool.declaration.input_schema as {
        properties: { days: { maximum: number } };
      }
    ).properties;
    expect(props.days.maximum).toBe(7);
  });

  it("says it needs a server when the runtime has no social port at all", async () => {
    const { ctx } = fakeCtx({ social: false });
    const out = await getMutualAvailabilityTool.run(ctx, { friendName: "Sam" });
    expect(out.result).toMatchObject({ ok: false, reason: "needs-server" });
  });
});
