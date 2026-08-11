import { describe, expect, it } from "vitest";
import { DEFAULT_PENDING_TTL_SEC, MemoryPendingActionStore } from "./ports";

describe("MemoryPendingActionStore", () => {
  it("returns what was put in", async () => {
    const store = new MemoryPendingActionStore();
    const nonce = await store.put({ tool: "add_event", input: { a: 1 } });
    expect(await store.peek(nonce)).toEqual({
      tool: "add_event",
      input: { a: 1 },
    });
  });

  it("take is single-use — the protection against a double tap", async () => {
    const store = new MemoryPendingActionStore();
    const nonce = await store.put("payload");

    expect(await store.take(nonce)).toBe("payload");
    // The second press of the same button commits nothing.
    expect(await store.take(nonce)).toBeNull();
  });

  it("peek does not consume, so a card can be redrawn", async () => {
    const store = new MemoryPendingActionStore();
    const nonce = await store.put("payload");
    expect(await store.peek(nonce)).toBe("payload");
    expect(await store.peek(nonce)).toBe("payload");
    expect(await store.take(nonce)).toBe("payload");
  });

  it("mints distinct nonces", async () => {
    const store = new MemoryPendingActionStore();
    const nonces = await Promise.all(
      Array.from({ length: 500 }, () => store.put("x")),
    );
    expect(new Set(nonces).size).toBe(nonces.length);
  });

  it("expires an entry after its TTL", async () => {
    let now = 1_000_000;
    const store = new MemoryPendingActionStore(() => now);
    const nonce = await store.put("payload", 60);

    now += 59_000;
    expect(await store.peek(nonce)).toBe("payload");

    now += 2_000;
    expect(await store.peek(nonce)).toBeNull();
    expect(await store.take(nonce)).toBeNull();
  });

  it("defaults to a fifteen-minute life", async () => {
    let now = 0;
    const store = new MemoryPendingActionStore(() => now);
    const nonce = await store.put("payload");

    now = (DEFAULT_PENDING_TTL_SEC - 1) * 1000;
    expect(await store.peek(nonce)).toBe("payload");

    now = (DEFAULT_PENDING_TTL_SEC + 1) * 1000;
    expect(await store.peek(nonce)).toBeNull();
  });

  it("takes an expired entry as a miss, not as its stale payload", async () => {
    let now = 0;
    const store = new MemoryPendingActionStore(() => now);
    const nonce = await store.put("payload", 10);
    now = 20_000;
    expect(await store.take(nonce)).toBeNull();
  });

  it("does not grow without bound", async () => {
    // A bot that is never restarted must not leak. Losing the oldest entry
    // costs one warm "ask me again".
    const store = new MemoryPendingActionStore();
    const first = await store.put("oldest");
    for (let i = 0; i < 5100; i++) await store.put(i);
    expect(await store.peek(first)).toBeNull();
  });
});
