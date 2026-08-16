import { describe, expect, it, vi } from "vitest";
import { encodeAction } from "./actions/codec";
import { createBotRuntime } from "./pipeline";
import type { LinkResolution, TokenBroker } from "./ports";
import {
  FIXTURE_ZONE,
  LINKS,
  RICH_CAPS,
  RecordingReplyPort,
  fakeCtx,
} from "./testing/fakes";
import { nowMinutes, today } from "./time";

function broker(resolution: LinkResolution, onUnlink = vi.fn()): TokenBroker {
  return {
    resolve: async () => resolution,
    unlink: onUnlink,
  };
}

const LINKED: LinkResolution = {
  linked: true,
  pendiUserId: "user:1",
  token: "tok",
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
  timezone: "Europe/London",
};

const UNLINKED: LinkResolution = {
  linked: false,
  linkUrl: "https://pendi.test/approve?code=abc",
};

function runtime(resolution: LinkResolution, fetchImpl?: typeof fetch) {
  return createBotRuntime({
    broker: broker(resolution),
    apiBaseUrl: "https://pendi.test/api",
    links: LINKS,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

describe("createBotRuntime — the link gate", () => {
  it("short-circuits a linked-only command with a warm invitation", async () => {
    const port = new RecordingReplyPort();
    // If the gate leaked, this would be a network call instead of a prompt.
    const fetchImpl = vi.fn(async () => {
      throw new Error("no request should be made for an unlinked caller");
    }) as unknown as typeof fetch;

    await runtime(UNLINKED, fetchImpl).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "day",
      caps: RICH_CAPS,
      reply: port,
    });

    const reply = port.final;
    expect(reply?.text).toContain("Let's get you connected first");
    // A URL button needs no custom id, which is why it can be drawn with no
    // session at all.
    expect(reply?.actions?.[0]).toMatchObject({ url: UNLINKED.linkUrl });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("says nothing about the failure being a failure", async () => {
    const port = new RecordingReplyPort();
    await runtime(UNLINKED).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "todo",
      subcommand: "list",
      caps: RICH_CAPS,
      reply: port,
    });
    const text = port.final?.text ?? "";
    for (const scolding of [
      "error",
      "failed",
      "denied",
      "unauthorized",
      "must",
    ]) {
      expect(text.toLowerCase()).not.toContain(scolding);
    }
  });

  it("shows the device code alongside the URL when there is one", async () => {
    const port = new RecordingReplyPort();
    await runtime({ ...UNLINKED, userCode: "WDJB-MJHT" }).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "day",
      caps: RICH_CAPS,
      reply: port,
    });
    expect(port.final?.text).toContain("WDJB-MJHT");
  });

  it("lets /link through unlinked — the one command that must work first", async () => {
    const port = new RecordingReplyPort();
    await runtime(UNLINKED).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "link",
      subcommand: "status",
      caps: RICH_CAPS,
      reply: port,
    });
    // Its own copy, not the gate's.
    expect(port.final?.text).toContain("Open this to connect");
    expect(port.final?.actions?.[0]).toMatchObject({ url: UNLINKED.linkUrl });
  });

  it("reports the connection when /link runs linked", async () => {
    const port = new RecordingReplyPort();
    await runtime(LINKED).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "link",
      subcommand: "status",
      caps: RICH_CAPS,
      reply: port,
    });
    expect(port.final?.text).toContain("You're connected");
    expect(port.final?.actions?.[0]).toMatchObject({ style: "danger" });
  });

  it("treats an unknown command as needing a session, never as unguarded", async () => {
    const port = new RecordingReplyPort();
    await runtime(UNLINKED).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "not-a-command",
      caps: RICH_CAPS,
      reply: port,
    });
    expect(port.final?.text).toContain("connected");
  });
});

describe("createBotRuntime — audience", () => {
  it("defaults every reply to private", async () => {
    const port = new RecordingReplyPort();
    await runtime(UNLINKED).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "day",
      caps: RICH_CAPS,
      reply: port,
    });
    expect(port.final?.audience).toBe("private");
  });
});

describe("createBotRuntime — actions", () => {
  it("answers an undecodable button warmly and without a session", async () => {
    const port = new RecordingReplyPort();
    const resolve = vi.fn(async () => LINKED);
    const rt = createBotRuntime({
      broker: { resolve, unlink: vi.fn() },
      apiBaseUrl: "https://pendi.test/api",
      links: LINKS,
    });

    await rt.handleAction({
      platform: { kind: "discord", userId: "u1" },
      actionId: "9|todo.done|todo:1",
      caps: RICH_CAPS,
      reply: port,
    });

    expect(port.final?.text).toContain("older Pendi");
    // No point minting a session to answer "that button is stale".
    expect(resolve).not.toHaveBeenCalled();
  });

  it("runs the two-step unlink without touching the broker on the first tap", async () => {
    const onUnlink = vi.fn();
    const port = new RecordingReplyPort();
    const rt = createBotRuntime({
      broker: broker(LINKED, onUnlink),
      apiBaseUrl: "https://pendi.test/api",
      links: LINKS,
    });

    await rt.handleAction({
      platform: { kind: "discord", userId: "u1" },
      actionId: encodeAction({ kind: "link.unlink", confirmed: false }),
      caps: RICH_CAPS,
      reply: port,
    });

    expect(onUnlink).not.toHaveBeenCalled();
    expect(port.final?.text).toContain("disconnects your Pendi account");
    expect(port.final?.actions?.[0]).toMatchObject({ style: "danger" });
  });

  it("disconnects on the confirmed tap", async () => {
    const onUnlink = vi.fn();
    const port = new RecordingReplyPort();
    const rt = createBotRuntime({
      broker: broker(LINKED, onUnlink),
      apiBaseUrl: "https://pendi.test/api",
      links: LINKS,
    });

    await rt.handleAction({
      platform: { kind: "discord", userId: "u1" },
      actionId: encodeAction({ kind: "link.unlink", confirmed: true }),
      caps: RICH_CAPS,
      reply: port,
    });

    expect(onUnlink).toHaveBeenCalledOnce();
    expect(port.final?.text).toContain("Disconnected");
  });
});

describe("createBotRuntime — a lapsed session", () => {
  it("asks the person to repeat rather than retrying a possible mutation", async () => {
    const port = new RecordingReplyPort();
    let calls = 0;
    // A 401 from the very first API call the handler makes.
    const fetchImpl = vi.fn(async () => {
      calls++;
      return new Response(JSON.stringify({ message: "nope" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    await runtime(LINKED, fetchImpl).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "track",
      subcommand: "list",
      caps: RICH_CAPS,
      reply: port,
    });

    expect(port.final?.text).toContain("signed out for a second");
    // The crucial assertion: exactly one attempt. Re-running a handler that may
    // have already written would log the same thing twice.
    expect(calls).toBe(1);
  });
});

describe("createBotRuntime — a broker that throws", () => {
  it("still answers the person, warmly", async () => {
    // Resolving happens before the handler's own try. A broker that throws
    // there — API down, secret unset, DNS gone — used to escape past an adapter
    // that had already deferred a reply, leaving the command silently
    // unanswered forever.
    const port = new RecordingReplyPort();
    const rt = createBotRuntime({
      broker: {
        resolve: async () => {
          throw new Error("service route answered 404");
        },
        unlink: vi.fn(),
      },
      apiBaseUrl: "https://pendi.test/api",
      links: LINKS,
    });

    await rt.handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "day",
      caps: RICH_CAPS,
      reply: port,
    });

    expect(port.finishes).toHaveLength(1);
    expect(port.final?.text).toContain("didn't work");
    // The operator's diagnostic is not the person's problem.
    expect(port.final?.text).not.toContain("404");
  });

  it("answers a pressed button too", async () => {
    const port = new RecordingReplyPort();
    const rt = createBotRuntime({
      broker: {
        resolve: async () => {
          throw new Error("boom");
        },
        unlink: vi.fn(),
      },
      apiBaseUrl: "https://pendi.test/api",
      links: LINKS,
    });

    await rt.handleAction({
      platform: { kind: "discord", userId: "u1" },
      actionId: encodeAction({ kind: "todo.done", todoId: "todo:1" }),
      caps: RICH_CAPS,
      reply: port,
    });

    expect(port.finishes).toHaveLength(1);
    expect(port.final?.text).toContain("didn't work");
  });

  it("does not swallow a handler's own failure silently either", async () => {
    const port = new RecordingReplyPort();
    const fetchImpl = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;

    await runtime(LINKED, fetchImpl).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "track",
      subcommand: "list",
      caps: RICH_CAPS,
      reply: port,
    });

    expect(port.finishes).toHaveLength(1);
    expect(port.final?.text).toContain("didn't work");
  });
});

describe("createBotRuntime — finishing once", () => {
  it("finishes a reply exactly once even when the handler streams its own", async () => {
    const port = new RecordingReplyPort();
    await runtime(UNLINKED).handleCommand({
      platform: { kind: "discord", userId: "u1" },
      command: "day",
      caps: RICH_CAPS,
      reply: port,
    });
    expect(port.finishes).toHaveLength(1);
  });
});

describe("one clock, three answers", () => {
  it("hands the handler a millisecond-true instant, never a rounded minute", async () => {
    // The trap this exists for: deriving `nowMs()` from `nowMin()` reads as a
    // tidy simplification and passes every date assertion in the suite, because
    // it is only wrong BELOW the minute. `fromDuration` adds onto that instant,
    // so "in 20 minutes" would silently land on :00 seconds for everybody — a
    // production behaviour change bought to make a fixture agree with itself.
    const port = new RecordingReplyPort();
    let dueAt: unknown;
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      dueAt = JSON.parse(String(init?.body ?? "{}")).dueAt;
      return new Response(
        JSON.stringify({
          id: "reminder:1",
          message: "water",
          dueAt,
          email: false,
          status: "pending",
          createdAt: "2027-06-15T10:20:33.456Z",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-06-15T10:20:33.456Z"));
      await runtime(LINKED, fetchImpl).handleCommand({
        platform: { kind: "discord", userId: "u1" },
        command: "remind",
        subcommand: "set",
        args: { what: "water", when: "in 20 minutes" },
        caps: RICH_CAPS,
        reply: port,
      });
    } finally {
      vi.useRealTimers();
    }

    // Exactly twenty minutes on, to the millisecond — not 10:40:00.000Z.
    expect(dueAt).toBe("2027-06-15T10:40:33.456Z");
  });

  it("answers every question about the fixture's now from one instant", () => {
    // The other trap: `fakeCtx` used to spell its day and its minutes by hand.
    // A third constant written out beside them is two facts that can disagree,
    // and the disagreement does not surface as a broken fixture — it surfaces
    // as a command refusing a time that has not happened yet, five files away.
    // Derived, they cannot come apart; this is what says so.
    const { zone } = fakeCtx();
    const at = new Date(zone.nowMs());
    expect(zone.today()).toBe(today(FIXTURE_ZONE, at));
    expect(zone.nowMin()).toBe(nowMinutes(FIXTURE_ZONE, at));
    expect(zone.timezone).toBe(FIXTURE_ZONE);
  });
});
