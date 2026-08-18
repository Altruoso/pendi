import { describe, expect, it, vi } from "vitest";
import { UpdateThrottle } from "./throttle";

describe("UpdateThrottle", () => {
  it("sends the first frame immediately", async () => {
    const seen: string[] = [];
    const t = new UpdateThrottle<string>(
      async (v) => {
        seen.push(v);
      },
      1000,
      () => 0,
    );
    t.push("a");
    await t.settle();
    expect(seen).toEqual(["a"]);
  });

  it("coalesces a burst into one send, keeping the newest frame", async () => {
    // Each frame is a complete rendering of the turn so far, not a diff — so
    // dropping intermediates loses nothing.
    const seen: string[] = [];
    let now = 0;
    const t = new UpdateThrottle<string>(
      async (v) => {
        seen.push(v);
      },
      1000,
      () => now,
    );

    t.push("a"); // sends immediately
    t.push("ab"); // held
    t.push("abc"); // held, replaces
    await t.settle();
    expect(seen).toEqual(["a"]);

    now = 1000;
    t.push("abcd");
    await t.settle();
    expect(seen).toEqual(["a", "abcd"]);
  });

  it("flushes on demand regardless of the interval", async () => {
    // What a finished tool does: the message just changed shape, so it should
    // not sit invisible for the rest of the second.
    const seen: string[] = [];
    let now = 0;
    const t = new UpdateThrottle<string>(
      async (v) => {
        seen.push(v);
      },
      1000,
      () => now,
    );
    t.push("a");
    now = 10;
    t.push("ab");
    t.flushNow();
    await t.settle();
    expect(seen).toEqual(["a", "ab"]);
  });

  it("does nothing on a flush with nothing held", async () => {
    const emit = vi.fn(async () => {});
    const t = new UpdateThrottle<string>(emit, 1000, () => 0);
    t.flushNow();
    t.flushNow();
    await t.settle();
    expect(emit).not.toHaveBeenCalled();
  });

  it("keeps emissions in order even when the platform is slow", async () => {
    // Without serialising, a slow first edit and a fast second can land out of
    // order and leave an older frame on screen.
    const seen: string[] = [];
    let now = 0;
    const t = new UpdateThrottle<string>(
      async (v) => {
        await new Promise((r) => setTimeout(r, v === "a" ? 20 : 0));
        seen.push(v);
      },
      1000,
      () => now,
    );
    t.push("a");
    now = 1000;
    t.push("b");
    now = 2000;
    t.push("c");
    await t.settle();
    expect(seen).toEqual(["a", "b", "c"]);
  });

  it("swallows a failed intermediate edit rather than failing the turn", async () => {
    // The terminal `finish` carries the same content and is the one that must
    // land; a transient edit failure must not abort a reply someone is waiting on.
    const now = 0;
    const t = new UpdateThrottle<string>(
      async () => {
        throw new Error("rate limited");
      },
      1000,
      () => now,
    );
    t.push("a");
    await expect(t.settle()).resolves.toBeUndefined();
  });

  it("stops its timer on settle, so nothing fires afterwards", async () => {
    const seen: string[] = [];
    const t = new UpdateThrottle<string>(
      async (v) => {
        seen.push(v);
      },
      5,
      () => Date.now(),
    );
    t.push("a");
    t.push("b"); // scheduled
    await t.settle();
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual(["a"]);
  });
});
