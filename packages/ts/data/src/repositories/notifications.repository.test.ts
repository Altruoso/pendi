import { describe, expect, it } from "vitest";
import { DeviceTokenRepository } from "./notifications.repository";

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function repo(results: unknown[][] = []) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return [results[i++] ?? []];
    },
  };
  return {
    r: new DeviceTokenRepository({ getDb: () => db as never } as never),
    calls,
  };
}

describe("DeviceTokenRepository.usersWithDevices", () => {
  it("limits USERS, not device rows", async () => {
    // The GROUP is load-bearing. Limiting device rows and de-duplicating in
    // memory silently drops users off the tail: someone with four devices eats
    // four slots, so a single-device user who has not opened the app lately
    // falls outside the window and simply stops being materialized, with
    // nothing anywhere saying so.
    const { r, calls } = repo([[{ user: "u1" }, { user: "u2" }]]);
    const out = await r.usersWithDevices(500);

    expect(calls[0].sql).toContain("GROUP BY user");
    expect(calls[0].params.lim).toBe(500);
    expect(out).toEqual(["u1", "u2"]);
  });

  it("still de-duplicates defensively", async () => {
    const { r } = repo([[{ user: "u1" }, { user: "u1" }]]);
    expect(await r.usersWithDevices()).toEqual(["u1"]);
  });
});

describe("NotificationRepository.getPrefsForUsers", () => {
  it("reads many users in ONE query", async () => {
    // Awaiting a prefs read per candidate inside the materialization loop was
    // a round trip each for up to 20k users every five minutes, to answer a
    // question that is false for almost all of them.
    const { NotificationRepository } = await import(
      "./notifications.repository"
    );
    const calls: Call[] = [];
    const db = {
      query: async (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        return [
          [
            { id: "u1", prefs: { planBlocks: true } },
            { id: "u2", prefs: { planBlocks: false } },
          ],
        ];
      },
    };
    const r = new NotificationRepository({ getDb: () => db as never } as never);
    const out = await r.getPrefsForUsers(["u1", "u2", "u3"]);

    expect(calls).toHaveLength(1);
    expect(out.get("u1")).toEqual({ planBlocks: true });
    expect(out.get("u2")).toEqual({ planBlocks: false });
    // A user with no stored blob is absent; the caller applies defaults.
    expect(out.has("u3")).toBe(false);
  });

  it("is a no-op for an empty audience", async () => {
    const { NotificationRepository } = await import(
      "./notifications.repository"
    );
    const calls: Call[] = [];
    const db = {
      query: async (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        return [[]];
      },
    };
    const r = new NotificationRepository({ getDb: () => db as never } as never);
    expect((await r.getPrefsForUsers([])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
