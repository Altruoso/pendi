import { describe, expect, it, vi } from "vitest";
import { PendiApiError } from "@pendi/client";
import type { LiveFocusSession } from "@pendi/types";
import { fakeClient, fakeCtx } from "../testing/fakes";
import { renderFocus } from "./focus.command";
import { resolveLeaf } from "./index";

function session(over: Partial<LiveFocusSession> = {}): LiveFocusSession {
  return {
    startedAt: "2026-08-11T09:00:00.000Z",
    workMin: 25,
    breakMin: 5,
    phase: "work",
    phaseStartedAt: "2026-08-11T09:00:00.000Z",
    phaseEndsAt: "2026-08-11T09:25:00.000Z",
    completedIntervals: 0,
    version: 3,
    updatedAt: "2026-08-11T09:00:00.000Z",
    ...over,
  };
}

function run(sub: string, api: Record<string, unknown>, args: unknown = {}) {
  const found = resolveLeaf("focus", sub);
  if (!found?.leaf.handler) throw new Error(`no /focus ${sub}`);
  return found.leaf.handler(
    fakeCtx({ api: fakeClient(api as never) }),
    args as Record<string, unknown>,
  );
}

const conflict = () =>
  new PendiApiError(409, "conflict", { code: "FOCUS_VERSION_CONFLICT" });

describe("/focus — versioned mutations", () => {
  it("reads the version fresh immediately before writing", async () => {
    // The version the bot last rendered may be minutes old; a CAS against it
    // fails every time the person used their phone in between.
    const pauseFocus = vi.fn(async () =>
      session({ phase: "paused", version: 4 }),
    );
    await run("pause", {
      getLiveFocus: async () => session({ version: 3 }),
      pauseFocus,
    });
    expect(pauseFocus).toHaveBeenCalledWith(3);
  });

  it("retries once with the fresh version when the same session moved", async () => {
    const pauseFocus = vi
      .fn()
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce(session({ phase: "paused", version: 9 }));
    const getLiveFocus = vi
      .fn()
      .mockResolvedValueOnce(session({ version: 3 }))
      .mockResolvedValueOnce(session({ version: 8 }));

    const reply = await run("pause", { getLiveFocus, pauseFocus });

    expect(pauseFocus.mock.calls).toEqual([[3], [8]]);
    expect(reply.text).toContain("Paused");
  });

  it("does NOT apply to a different session that took the slot", async () => {
    // The version alone cannot tell you this: a new run has its own version
    // sequence, and pausing it would pause something the person just started.
    const pauseFocus = vi.fn().mockRejectedValueOnce(conflict());
    const getLiveFocus = vi
      .fn()
      .mockResolvedValueOnce(session({ startedAt: "2026-08-11T09:00:00.000Z" }))
      .mockResolvedValueOnce(
        session({ startedAt: "2026-08-11T11:00:00.000Z", version: 1 }),
      );

    const reply = await run("pause", { getLiveFocus, pauseFocus });

    expect(pauseFocus).toHaveBeenCalledOnce();
    expect(reply.text).toContain("Someone got there first");
  });

  it("concedes warmly after a second conflict rather than fighting on", async () => {
    const pauseFocus = vi.fn().mockRejectedValue(conflict());
    const getLiveFocus = vi.fn(async () => session());

    const reply = await run("pause", { getLiveFocus, pauseFocus });

    expect(pauseFocus).toHaveBeenCalledTimes(2);
    expect(reply.text).toContain("Someone got there first");
  });

  it("re-throws a non-conflict error instead of swallowing it", async () => {
    await expect(
      run("pause", {
        getLiveFocus: async () => session(),
        pauseFocus: async () => {
          throw new PendiApiError(500, "boom");
        },
      }),
    ).rejects.toThrow();
  });

  it("stops without applying when a different session now holds the slot", async () => {
    const stopFocus = vi.fn().mockRejectedValueOnce(conflict());
    const getLiveFocus = vi
      .fn()
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(
        session({ startedAt: "2026-08-11T12:00:00.000Z" }),
      );

    const reply = await run("stop", { getLiveFocus, stopFocus });

    expect(stopFocus).toHaveBeenCalledOnce();
    expect(reply.text).toContain("Someone got there first");
  });
});

describe("/focus — the empty and busy states", () => {
  it("treats an empty 200 as 'nothing running', warmly", async () => {
    // `GET /focus/live` answers 200 with an empty body when idle — never a 404,
    // so this really is "no timer" and not a swallowed error.
    const reply = await run("status", { getLiveFocus: async () => null });
    expect(reply.text).toContain("No timer running");
    expect(reply.text).toContain("whenever you're ready");
  });

  it("says nothing to pause when nothing is running", async () => {
    const pauseFocus = vi.fn();
    const reply = await run("pause", {
      getLiveFocus: async () => null,
      pauseFocus,
    });
    expect(pauseFocus).not.toHaveBeenCalled();
    expect(reply.text).toContain("No timer running");
  });

  it("never replaces a running timer on the person's behalf", async () => {
    // `replace: true` discards a run in progress, and nobody asked for that.
    const startFocus = vi.fn(
      async (_input: { replace?: boolean }): Promise<LiveFocusSession> => {
        throw new PendiApiError(409, "active", {
          code: "FOCUS_ALREADY_ACTIVE",
        });
      },
    );
    const reply = await run(
      "start",
      { startFocus, getLiveFocus: async () => session() },
      {},
    );
    expect(startFocus).toHaveBeenCalledOnce();
    expect(startFocus.mock.calls[0][0]).toMatchObject({ replace: false });
    expect(reply.text).toContain("already going");
  });

  it("starts with the documented defaults", async () => {
    const startFocus = vi.fn(async () => session());
    await run("start", { startFocus }, {});
    expect(startFocus).toHaveBeenCalledWith({
      workMin: 25,
      breakMin: 5,
      replace: false,
    });
  });

  it("reads the timer against the person's clock, not the host's", async () => {
    // Every command path passes `ctx.zone.nowMs()` into `renderFocus`, so what
    // the card says is decided by the same clock the rest of the reply is. The
    // host is pinned somewhere absurd on purpose: reaching for `Date.now()`
    // here would put this session hours past its own end and the card would
    // report a timer that had run out rather than one with time left on it.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2031-03-04T22:15:00.000Z"));
      const running = session({
        startedAt: "2026-08-11T04:20:00.000Z",
        phaseStartedAt: "2026-08-11T04:20:00.000Z",
        phaseEndsAt: "2026-08-11T04:45:00.000Z",
        updatedAt: "2026-08-11T04:20:00.000Z",
      });
      const reply = await run("status", {
        getLiveFocus: vi.fn(async () => running),
      });
      // The fixture person is at 04:30Z, ten minutes into a 25-minute phase
      // that ends at 04:45Z — which is 10:15 where they live.
      expect(reply.card?.subtitle).toBe("15 min left");
      expect(reply.card?.fields?.find((f) => f.label === "Ends")?.value).toBe(
        "10:15",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("renderFocus", () => {
  const now = Date.parse("2026-08-11T09:10:00.000Z");

  it("shows the phase, what's left, and the controls", () => {
    const reply = renderFocus(session(), undefined, now);
    expect(reply.card?.title).toBe("Focusing");
    expect(reply.card?.subtitle).toContain("15 min left");
    expect(reply.actions?.map((a) => a.label)).toEqual(["Pause", "Stop"]);
  });

  it("offers Resume rather than Pause while held", () => {
    const held = session({
      phase: "paused",
      phaseEndsAt: undefined,
      pausedFrom: "work",
      pausedRemainingSec: 600,
    });
    const reply = renderFocus(held, undefined, now);
    expect(reply.card?.title).toBe("Paused");
    expect(reply.actions?.map((a) => a.label)).toEqual(["Resume", "Stop"]);
  });

  it("computes an end time and shows it on the person's own clock", () => {
    // `deriveFocusNow` gives a remainder, not an end time. A raw ISO string is
    // a machine timestamp in a sentence about when somebody gets a break — and
    // in the wrong zone for everyone outside UTC.
    const utc = renderFocus(session(), undefined, now, "UTC");
    expect(utc.card?.fields?.find((f) => f.label === "Ends")?.value).toBe(
      "09:25",
    );

    const kolkata = renderFocus(session(), undefined, now, "Asia/Kolkata");
    expect(kolkata.card?.fields?.find((f) => f.label === "Ends")?.value).toBe(
      "14:55",
    );
  });

  it("gives a held timer no end time, because it has none", () => {
    const held = session({
      phase: "paused",
      phaseEndsAt: undefined,
      pausedFrom: "work",
      pausedRemainingSec: 600,
    });
    const reply = renderFocus(held, undefined, now);
    expect(reply.card?.fields?.find((f) => f.label === "Ends")).toBeUndefined();
  });

  it("offers rather than alarms about a long-untouched paused session", () => {
    // A paused timer has no deadline it could have missed, so its age is the
    // only evidence it was walked away from.
    const forgotten = session({
      phase: "paused",
      phaseEndsAt: undefined,
      pausedFrom: "work",
      pausedRemainingSec: 600,
      updatedAt: "2026-08-10T09:00:00.000Z",
    });
    const reply = renderFocus(
      forgotten,
      undefined,
      Date.parse("2026-08-11T09:00:00.000Z"),
    );
    expect(reply.text).toContain("still going?");
    // Nothing is cleaned up behind the person's back, and nothing shouts.
    expect(reply.text).not.toContain("!");
    expect(reply.text.toLowerCase()).not.toContain("abandoned");
    expect(reply.text.toLowerCase()).not.toContain("expired");
  });

  it("does not call a running timer forgotten just because the row is old", () => {
    // It is touched by its own phase boundary: one ending in 25 minutes cannot
    // have been walked away from, however long ago it was written.
    const reply = renderFocus(
      session({ updatedAt: "2026-08-10T09:00:00.000Z" }),
      undefined,
      Date.parse("2026-08-11T09:00:00.000Z"),
    );
    expect(reply.text).not.toContain("still going?");
  });

  it("every control carries a text fallback a person can type", () => {
    for (const btn of renderFocus(session(), undefined, now).actions ?? []) {
      expect(btn.textFallback).toMatch(/^\/focus /);
    }
  });
});
