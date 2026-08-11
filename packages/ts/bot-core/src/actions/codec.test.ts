import { describe, expect, it } from "vitest";
import { DISCORD_LIMITS } from "../limits";
import { MemoryPendingActionStore } from "../ports";
import {
  ACTION_ID_BUDGET,
  ActionTooLargeError,
  decodeAction,
  encodeAction,
  encodeActionRef,
  pageCursorBudget,
} from "./codec";
import type { BotAction } from "./types";

/** One of every kind, so a new variant that forgets its codec arm fails here
 *  rather than in production. */
const EVERY_ACTION: BotAction[] = [
  { kind: "todo.done", todoId: "todo:abc" },
  { kind: "tracker.log", trackerId: "tracker:xyz", delta: 1 },
  { kind: "tracker.log", trackerId: "tracker:xyz", delta: -2.5 },
  { kind: "media.track", nonce: "n1" },
  { kind: "playlist.ep", mediaId: "media:9" },
  { kind: "progress.pick", subject: "pursuit", id: "p:1" },
  { kind: "progress.pick", subject: "project-step", id: "s:1", extra: "pr:1" },
  { kind: "progress.pick", subject: "media", id: "m:1" },
  { kind: "pomodoro.ctl", op: "start" },
  { kind: "pomodoro.ctl", op: "pause" },
  { kind: "pomodoro.ctl", op: "resume" },
  { kind: "pomodoro.ctl", op: "stop" },
  { kind: "page.turn", cursor: "playlist:tv", page: 1 },
  { kind: "page.turn", cursor: "playlist:tv", page: 3 },
  { kind: "ai.commit", nonce: "abc123" },
  { kind: "ai.dismiss", nonce: "abc123" },
  { kind: "link.unlink", confirmed: false },
  { kind: "link.unlink", confirmed: true },
  { kind: "ref", of: "progress.pick", nonce: "n9" },
];

describe("action codec", () => {
  it("round-trips every action kind exactly", () => {
    for (const action of EVERY_ACTION) {
      expect(decodeAction(encodeAction(action))).toEqual(action);
    }
  });

  it("keeps every fixed-shape action inside the id budget", () => {
    for (const action of EVERY_ACTION) {
      expect(encodeAction(action).length).toBeLessThanOrEqual(ACTION_ID_BUDGET);
    }
  });

  it("distinguishes actions that differ only in one field", () => {
    // Injectivity, not spot checks: no two distinct actions may share an id, or
    // one button would silently do another's work.
    const seen = new Map<string, BotAction>();
    for (const action of EVERY_ACTION) {
      const id = encodeAction(action);
      expect(seen.has(id), `collision on ${id}`).toBe(false);
      seen.set(id, action);
    }
  });

  it("survives separators and escapes inside a field", () => {
    // A tracker named by a user can contain anything; an id that ate the
    // separator would shift every field after it.
    const nasty: BotAction = {
      kind: "progress.pick",
      subject: "pursuit",
      id: "a|b\\c||d",
      extra: "e\\|f",
    };
    expect(decodeAction(encodeAction(nasty))).toEqual(nasty);
  });

  it("refuses an unknown version rather than guessing at its fields", () => {
    const current = encodeAction({ kind: "todo.done", todoId: "todo:1" });
    expect(decodeAction(current.replace(/^1\|/, "2|"))).toBeNull();
    expect(decodeAction(current.replace(/^1\|/, "0|"))).toBeNull();
  });

  it("refuses an unknown kind", () => {
    expect(decodeAction("1|todo.undo|todo:1")).toBeNull();
  });

  it("refuses a malformed payload instead of half-parsing it", () => {
    expect(decodeAction("1|tracker.log|tracker:1|not-a-number")).toBeNull();
    expect(decodeAction("1|tracker.log")).toBeNull();
    expect(decodeAction("1|progress.pick|nonsense|id")).toBeNull();
    expect(decodeAction("1|pomodoro.ctl|rewind")).toBeNull();
    expect(decodeAction("1|link.unlink|maybe")).toBeNull();
    expect(decodeAction("")).toBeNull();
    expect(decodeAction("garbage")).toBeNull();
  });

  it("refuses a truncated tracker.log rather than reading it as a zero delta", () => {
    // `Number("")` is 0, not NaN. A delta of zero is not a no-op: a zero result
    // REMOVES the day's key (docs/BOT.md), so this decoding would let a
    // truncated button erase a day of somebody's tracker.
    expect(decodeAction("1|tracker.log|tracker:abc|")).toBeNull();
    expect(decodeAction("1|tracker.log|tracker:abc|   ")).toBeNull();
    expect(decodeAction("1|tracker.log||1")).toBeNull();
    // An EXPLICIT zero still decodes: it is well-formed, and the distinction
    // being drawn is between "somebody wrote 0" and "the field fell off".
    expect(decodeAction("1|tracker.log|tracker:abc|0")).toEqual({
      kind: "tracker.log",
      trackerId: "tracker:abc",
      delta: 0,
    });
  });

  it("names the offending action when a payload will not fit", () => {
    // A message that gives a length and a budget but not the button leaves a
    // developer grepping; every progress.pick looks alike.
    try {
      encodeAction({
        kind: "progress.pick",
        subject: "pursuit",
        id: "x".repeat(400),
      });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(ActionTooLargeError);
      const e = err as ActionTooLargeError;
      expect(e.kind).toBe("progress.pick");
      expect(e.message).toContain("progress.pick");
      expect(e.message).toContain("encodeActionRef");
    }
  });

  it("honours a platform's own id budget", () => {
    const action: BotAction = { kind: "todo.done", todoId: "todo:abcdefghij" };
    // Fits comfortably at Discord's budget…
    expect(() =>
      encodeAction(action, DISCORD_LIMITS.actionIdChars),
    ).not.toThrow();
    // …and not on a platform with a tiny one.
    expect(() => encodeAction(action, 12)).toThrow(ActionTooLargeError);
  });

  it("refuses a ref that points at another ref", () => {
    // Otherwise a corrupted store entry could bounce the resolver forever.
    expect(decodeAction("1|ref|ref|n1")).toBeNull();
  });

  it("throws rather than truncating an oversized payload", () => {
    const huge: BotAction = {
      kind: "progress.pick",
      subject: "pursuit",
      id: "x".repeat(200),
    };
    expect(() => encodeAction(huge)).toThrow(ActionTooLargeError);
  });

  it("spills an oversized payload to the store and resolves back to it", async () => {
    const store = new MemoryPendingActionStore();
    const huge: BotAction = {
      kind: "progress.pick",
      subject: "project-step",
      id: "s".repeat(120),
      extra: "p".repeat(60),
    };

    const id = await encodeActionRef(huge, store);
    expect(id.length).toBeLessThanOrEqual(ACTION_ID_BUDGET);

    const decoded = decodeAction(id);
    expect(decoded).toEqual({
      kind: "ref",
      of: "progress.pick",
      nonce: expect.any(String),
    });
    // The envelope's nonce fetches the original action back intact.
    const restored = await store.peek((decoded as { nonce: string }).nonce);
    expect(restored).toEqual(huge);
  });

  it("encodes inline when it fits, without touching the store", async () => {
    let puts = 0;
    const store = {
      put: async (p: unknown) => {
        puts++;
        return new MemoryPendingActionStore().put(p);
      },
    };
    const small: BotAction = { kind: "todo.done", todoId: "todo:1" };
    expect(await encodeActionRef(small, store)).toBe(encodeAction(small));
    expect(puts).toBe(0);
  });
});

describe("page.turn", () => {
  it("refuses a page number that would address no page", () => {
    // `Number("")` is 0 and `Number("0")` is 0, so a truncated or hand-edited
    // id would otherwise decode to page zero and every list handler would have
    // to defend against it separately.
    expect(decodeAction("1|page.turn|cursor|0")).toBeNull();
    expect(decodeAction("1|page.turn|cursor|")).toBeNull();
    expect(decodeAction("1|page.turn|cursor|-2")).toBeNull();
    expect(decodeAction("1|page.turn|cursor|nope")).toBeNull();
  });

  it("refuses an empty cursor, which resolves to no list", () => {
    expect(decodeAction("1|page.turn||2")).toBeNull();
  });

  it("keeps a cursor whose characters would break the field split", () => {
    // A cursor is opaque, so it may legally contain the separator; escaping has
    // to survive the round trip or every field after it shifts.
    const action: BotAction = {
      kind: "page.turn",
      cursor: "a|b\\c",
      page: 2,
    };
    expect(decodeAction(encodeAction(action))).toEqual(action);
  });

  it("says exactly how much cursor fits, to the character", () => {
    // The boundary is the whole point of the number: one char under encodes
    // inline and works forever, one char over spills to a store with a TTL.
    const budget = pageCursorBudget(DISCORD_LIMITS.actionIdChars);
    const exact: BotAction = {
      kind: "page.turn",
      cursor: "c".repeat(budget),
      page: 9999,
    };
    expect(() =>
      encodeAction(exact, DISCORD_LIMITS.actionIdChars),
    ).not.toThrow();

    const oversize: BotAction = {
      kind: "page.turn",
      cursor: "c".repeat(budget + 1),
      page: 9999,
    };
    expect(() => encodeAction(oversize, DISCORD_LIMITS.actionIdChars)).toThrow(
      ActionTooLargeError,
    );
  });

  it("gives a richer platform a bigger cursor than the conservative default", () => {
    expect(pageCursorBudget(DISCORD_LIMITS.actionIdChars)).toBeGreaterThan(
      pageCursorBudget(),
    );
  });

  it("spills an oversized cursor to the store and still turns the page", async () => {
    // The TTL tradeoff the docs describe, demonstrated: paging never breaks
    // because a cursor got long, it just stops outliving the store entry.
    const store = new MemoryPendingActionStore();
    const big: BotAction = {
      kind: "page.turn",
      cursor: "c".repeat(pageCursorBudget(DISCORD_LIMITS.actionIdChars) + 20),
      page: 4,
    };
    const id = await encodeActionRef(big, store, DISCORD_LIMITS.actionIdChars);
    const decoded = decodeAction(id);
    expect(decoded).toEqual({
      kind: "ref",
      of: "page.turn",
      nonce: expect.any(String),
    });
    expect(await store.peek((decoded as { nonce: string }).nonce)).toEqual(big);
  });
});
