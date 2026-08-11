import { describe, expect, it } from "vitest";
import type { LinkResolution, TokenBroker } from "./ports";
import { REFRESH_MARGIN_MS, SessionCache, isAuthLapse } from "./session";

/** A broker that counts mints and hands out a token with a controllable TTL. */
function countingBroker(ttlMs = 15 * 60_000) {
  let mints = 0;
  let unlinks = 0;
  let linked = true;
  const broker: TokenBroker = {
    async resolve(): Promise<LinkResolution> {
      if (!linked)
        return { linked: false, linkUrl: "https://pendi.test/approve" };
      mints++;
      return {
        linked: true,
        token: `token-${mints}`,
        pendiUserId: "user:1",
        expiresAt: new Date(now() + ttlMs).toISOString(),
        timezone: "Europe/London",
      };
    },
    async unlink() {
      unlinks++;
    },
  };
  let clock = Date.now();
  const now = () => clock;
  return {
    broker,
    now,
    advance: (ms: number) => {
      clock += ms;
    },
    get mints() {
      return mints;
    },
    get unlinks() {
      return unlinks;
    },
    setLinked: (v: boolean) => {
      linked = v;
    },
  };
}

describe("SessionCache", () => {
  it("reuses a live session instead of re-minting", async () => {
    const h = countingBroker();
    const cache = new SessionCache(h.broker, h.now);

    await cache.resolve("discord", "u1");
    await cache.resolve("discord", "u1");
    await cache.resolve("discord", "u1");

    expect(h.mints).toBe(1);
  });

  it("re-mints proactively before the token actually expires", async () => {
    const ttl = 15 * 60_000;
    const h = countingBroker(ttl);
    const cache = new SessionCache(h.broker, h.now);

    await cache.resolve("discord", "u1");
    expect(h.mints).toBe(1);

    // Still comfortably valid — no new mint.
    h.advance(ttl - REFRESH_MARGIN_MS - 5_000);
    await cache.resolve("discord", "u1");
    expect(h.mints).toBe(1);

    // Inside the margin: the token is still technically good, and we replace it
    // anyway so a handler can't start with three seconds left.
    h.advance(10_000);
    await cache.resolve("discord", "u1");
    expect(h.mints).toBe(2);
  });

  it("keeps identities apart", async () => {
    const h = countingBroker();
    const cache = new SessionCache(h.broker, h.now);
    await cache.resolve("discord", "u1");
    await cache.resolve("discord", "u2");
    expect(h.mints).toBe(2);
    expect(cache.currentToken("discord", "u1")).not.toBe(
      cache.currentToken("discord", "u2"),
    );
  });

  it("mints once for a burst from the same person", async () => {
    const h = countingBroker();
    const cache = new SessionCache(h.broker, h.now);
    await Promise.all([
      cache.resolve("discord", "u1"),
      cache.resolve("discord", "u1"),
      cache.resolve("discord", "u1"),
    ]);
    expect(h.mints).toBe(1);
  });

  it("does not cache an unlinked answer", async () => {
    // Somebody who approves in another tab must be linked on their very next
    // command, not after a TTL they can't see.
    const h = countingBroker();
    h.setLinked(false);
    const cache = new SessionCache(h.broker, h.now);

    const first = await cache.resolve("discord", "u1");
    expect(first.linked).toBe(false);

    h.setLinked(true);
    const second = await cache.resolve("discord", "u1");
    expect(second.linked).toBe(true);
  });

  it("forgets a session on invalidate, so the next call mints fresh", async () => {
    const h = countingBroker();
    const cache = new SessionCache(h.broker, h.now);
    await cache.resolve("discord", "u1");
    expect(cache.currentToken("discord", "u1")).toBe("token-1");

    cache.invalidate("discord", "u1");
    expect(cache.currentToken("discord", "u1")).toBeUndefined();

    await cache.resolve("discord", "u1");
    expect(h.mints).toBe(2);
  });

  it("treats an unparseable expiry as already expired", async () => {
    let calls = 0;
    const broker: TokenBroker = {
      async resolve(): Promise<LinkResolution> {
        calls++;
        return {
          linked: true,
          token: `t${calls}`,
          pendiUserId: "user:1",
          expiresAt: "not-a-date",
        };
      },
      async unlink() {},
    };
    const cache = new SessionCache(broker);
    await cache.resolve("discord", "u1");
    await cache.resolve("discord", "u1");
    // Holding a token of unknown age would be worse than re-minting.
    expect(calls).toBe(2);
  });

  it("drops the cached session when unlinking", async () => {
    const h = countingBroker();
    const cache = new SessionCache(h.broker, h.now);
    await cache.resolve("discord", "u1");
    await cache.unlink("discord", "u1");
    expect(h.unlinks).toBe(1);
    expect(cache.currentToken("discord", "u1")).toBeUndefined();
  });

  it("mentions the timezone guess exactly once", async () => {
    const h = countingBroker();
    const cache = new SessionCache(h.broker, h.now);
    await cache.resolve("discord", "u1");
    expect(cache.claimZoneGuessMention("discord", "u1")).toBe(true);
    expect(cache.claimZoneGuessMention("discord", "u1")).toBe(false);
    expect(cache.claimZoneGuessMention("discord", "u1")).toBe(false);
  });
});

describe("isAuthLapse", () => {
  it("is true only for a 401", () => {
    expect(isAuthLapse({ status: 401 })).toBe(true);
    // A 403 means the token is fine and the ANSWER is no — re-minting would
    // loop forever without changing anything.
    expect(isAuthLapse({ status: 403 })).toBe(false);
    expect(isAuthLapse({ status: 500 })).toBe(false);
    expect(isAuthLapse(new Error("boom"))).toBe(false);
    expect(isAuthLapse(null)).toBe(false);
    expect(isAuthLapse(undefined)).toBe(false);
  });
});
