import { describe, expect, it, vi } from "vitest";
import { createDeviceAuthTokenBroker } from "./device-auth";
import { createHttpTokenBroker } from "./http";

/** A fetch double that answers by URL+method, and records what it was sent. */
function fakeFetch(
  routes: Record<
    string,
    (req: { body: unknown; headers: Headers }) => Response
  >,
) {
  const calls: {
    url: string;
    method: string;
    headers: Headers;
    body: unknown;
  }[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: u, method, headers, body });
    // Match on "METHOD path-without-query". Decoded, because the client
    // percent-encodes record ids (`link:1` → `link%3A1`) and the routes below
    // read better spelled the way the API documents them.
    const path = decodeURIComponent(
      u.replace(/^https?:\/\/[^/]+/, "").split("?")[0],
    );
    const handler = routes[`${method} ${path}`];
    if (!handler) return new Response("not found", { status: 404 });
    return handler({ body, headers });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("createHttpTokenBroker", () => {
  it("checks status before minting, and mints only when linked", async () => {
    const { impl, calls } = fakeFetch({
      "GET /api/integrations/service/link": () => json({ linked: true }),
      "POST /api/integrations/service/session": () =>
        json({
          token: "tok",
          expiresAt: "2026-08-11T12:15:00.000Z",
          userId: "user:1",
          timezone: "Asia/Kolkata",
        }),
    });

    const broker = createHttpTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      serviceSecret: "s3cret",
      fetch: impl,
    });
    const res = await broker.resolve("discord", "123");

    expect(res).toEqual({
      linked: true,
      token: "tok",
      expiresAt: "2026-08-11T12:15:00.000Z",
      pendiUserId: "user:1",
      timezone: "Asia/Kolkata",
    });
    // Status first: minting stamps `lastUsedAt`, and stamping it for a command
    // about to be refused would make the audit line a lie.
    expect(calls.map((c) => `${c.method} ${c.url.split("?")[0]}`)).toEqual([
      "GET https://pendi.test/api/integrations/service/link",
      "POST https://pendi.test/api/integrations/service/session",
    ]);
  });

  it("sends the secret on every service call and nowhere else", async () => {
    const { impl, calls } = fakeFetch({
      "GET /api/integrations/service/link": () => json({ linked: true }),
      "POST /api/integrations/service/session": () =>
        json({
          token: "t",
          expiresAt: "2026-01-01T00:00:00.000Z",
          userId: "u",
        }),
    });
    const broker = createHttpTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      serviceSecret: "s3cret",
      fetch: impl,
    });
    await broker.resolve("discord", "123");
    for (const c of calls) {
      expect(c.headers.get("x-integration-secret")).toBe("s3cret");
    }
  });

  it("starts a link and hands back the approval URL when not linked", async () => {
    const { impl, calls } = fakeFetch({
      "GET /api/integrations/service/link": () => json({ linked: false }),
      "POST /api/integrations/service/link": () =>
        json({
          approveUrl: "https://pendi.test/approve?code=abc",
          expiresAt: "2026-08-11T12:10:00.000Z",
        }),
    });
    const broker = createHttpTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      serviceSecret: "s",
      fetch: impl,
      label: (_p, id) => `@user-${id}`,
    });

    const res = await broker.resolve("discord", "123");
    expect(res).toEqual({
      linked: false,
      linkUrl: "https://pendi.test/approve?code=abc",
    });
    // Never mints for an unlinked identity.
    expect(calls.some((c) => c.url.includes("/session"))).toBe(false);
    // The label reaches the approval page, so a person can see what is asking.
    const start = calls.find((c) => c.method === "POST");
    expect(start?.body).toMatchObject({
      platform: "discord",
      platformUserId: "123",
      label: "@user-123",
    });
  });

  it("names the missing secret when the routes 404", async () => {
    // Unset ⇒ the routes do not exist (they 404, not 401, so a deployment
    // cannot be probed). An operator hitting this has forgotten the env var.
    const { impl } = fakeFetch({});
    const broker = createHttpTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      serviceSecret: "s",
      fetch: impl,
    });
    await expect(broker.resolve("discord", "1")).rejects.toThrow(
      /INTEGRATION_SERVICE_SECRET/,
    );
  });

  it("unlinks as the person, through their own links", async () => {
    // There is deliberately no service route for revocation: the secret must
    // not be able to sever somebody's link on its own.
    const del = vi.fn();
    const { impl } = fakeFetch({
      "GET /api/integrations/service/link": () => json({ linked: true }),
      "POST /api/integrations/service/session": () =>
        json({
          token: "t",
          expiresAt: "2099-01-01T00:00:00.000Z",
          userId: "u",
        }),
      "GET /api/integrations": () =>
        json([
          {
            id: "link:1",
            platform: "discord",
            platformUserId: "123",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
          {
            id: "link:2",
            platform: "discord",
            platformUserId: "999",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ]),
      "DELETE /api/integrations/link:1": () => {
        del();
        return new Response(null, { status: 204 });
      },
    });

    const broker = createHttpTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      serviceSecret: "s",
      fetch: impl,
    });
    await broker.unlink("discord", "123");
    // Deletes only the identity asked about, never the person's other links.
    expect(del).toHaveBeenCalledOnce();
  });

  it("treats unlinking an already-disconnected identity as success", async () => {
    const { impl } = fakeFetch({
      "GET /api/integrations/service/link": () => json({ linked: false }),
      "POST /api/integrations/service/link": () =>
        json({
          approveUrl: "https://x",
          expiresAt: "2026-01-01T00:00:00.000Z",
        }),
    });
    const broker = createHttpTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      serviceSecret: "s",
      fetch: impl,
    });
    await expect(broker.unlink("discord", "1")).resolves.toBeUndefined();
  });
});

describe("createDeviceAuthTokenBroker", () => {
  it("hands back the verification URI and code without blocking", async () => {
    const { impl } = fakeFetch({
      "POST /api/auth/device/code": () =>
        json({
          device_code: "dev-1",
          user_code: "WDJB-MJHT",
          verification_uri: "https://pendi.test/device",
          verification_uri_complete:
            "https://pendi.test/device?user_code=WDJB-MJHT",
          interval: 5,
          expires_in: 600,
        }),
      "POST /api/auth/device/token": () =>
        json({ error: "authorization_pending" }),
    });

    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
    });
    const res = await broker.resolve("discord", "123");

    expect(res).toEqual({
      linked: false,
      // The pre-filled URL is preferred — it saves retyping the code.
      linkUrl: "https://pendi.test/device?user_code=WDJB-MJHT",
      userCode: "WDJB-MJHT",
    });
  });

  it("reuses a live flow instead of burning a new code per command", async () => {
    // Two codes for two commands would leave the person looking at one that no
    // longer works.
    let codes = 0;
    const { impl } = fakeFetch({
      "POST /api/auth/device/code": () => {
        codes++;
        return json({
          device_code: `dev-${codes}`,
          user_code: `CODE-${codes}`,
          verification_uri: "https://pendi.test/device",
          interval: 60,
          expires_in: 600,
        });
      },
      "POST /api/auth/device/token": () =>
        json({ error: "authorization_pending" }),
    });

    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
    });
    const a = await broker.resolve("discord", "123");
    const b = await broker.resolve("discord", "123");

    expect(codes).toBe(1);
    expect(a).toEqual(b);
  });

  it("falls back to a constructed URI when the server sends none", async () => {
    const { impl } = fakeFetch({
      "POST /api/auth/device/code": () =>
        json({
          device_code: "d",
          user_code: "C",
          interval: 60,
          expires_in: 600,
        }),
      "POST /api/auth/device/token": () =>
        json({ error: "authorization_pending" }),
    });
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
    });
    const res = await broker.resolve("discord", "1");
    expect(res).toMatchObject({
      linkUrl: "https://pendi.test/api/auth/device",
    });
  });

  it("reports linked once a grant is stored, and never re-asks", async () => {
    const store = new Map<string, { token: string; expiresAtMs: number }>();
    const { impl, calls } = fakeFetch({});
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });

    store.set("discord:123", {
      token: "granted",
      expiresAtMs: Date.now() + 60_000,
    });
    const res = await broker.resolve("discord", "123");

    expect(res).toMatchObject({ linked: true, token: "granted" });
    // No device code requested for somebody already authorised.
    expect(calls).toHaveLength(0);
  });

  it("starts a fresh flow once the grant has lapsed", async () => {
    const store = new Map<string, { token: string; expiresAtMs: number }>([
      ["discord:123", { token: "old", expiresAtMs: Date.now() - 1 }],
    ]);
    const { impl } = fakeFetch({
      "POST /api/auth/device/code": () =>
        json({
          device_code: "d",
          user_code: "NEW-CODE",
          verification_uri: "https://pendi.test/device",
          interval: 60,
          expires_in: 600,
        }),
      "POST /api/auth/device/token": () =>
        json({ error: "authorization_pending" }),
    });
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });

    const res = await broker.resolve("discord", "123");
    expect(res).toMatchObject({ linked: false, userCode: "NEW-CODE" });
  });

  it("uses the lifetime the server states, not a guess of its own", async () => {
    // Substituting a flat 30 days meant a self-host with 7-day sessions served
    // a dead token for another 23 — every command failing on a session the
    // broker still believed in.
    const store = new Map<string, { token: string; expiresAtMs: number }>();
    const sevenDays = 7 * 24 * 60 * 60;
    const { impl } = fakeFetch({
      "POST /api/auth/device/code": () =>
        json({
          device_code: "d",
          user_code: "C",
          verification_uri: "https://pendi.test/device",
          interval: 0.001,
          expires_in: 600,
        }),
      "POST /api/auth/device/token": () =>
        json({ access_token: "granted", expires_in: sevenDays }),
    });
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });

    await broker.resolve("discord", "123");
    // Let the background poll pick the grant up.
    await new Promise((r) => setTimeout(r, 40));

    const grant = store.get("discord:123");
    expect(grant?.token).toBe("granted");
    const lifetimeMs = (grant?.expiresAtMs ?? 0) - Date.now();
    expect(lifetimeMs).toBeGreaterThan((sevenDays - 60) * 1000);
    expect(lifetimeMs).toBeLessThan((sevenDays + 60) * 1000);
  });

  it("drops a dead grant on invalidate, without disconnecting the person", async () => {
    // The session cache clearing its own copy is not enough: this broker CACHES
    // a credential, so the next resolve would hand the same dead grant straight
    // back — forever, or until its own clock ran out days later.
    const store = new Map<string, { token: string; expiresAtMs: number }>([
      ["discord:123", { token: "dead", expiresAtMs: Date.now() + 9e8 }],
    ]);
    const { impl, calls } = fakeFetch({});
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });

    await broker.invalidate?.("discord", "123");
    expect(store.has("discord:123")).toBe(false);
    // NOT a sign-out: the person never asked to disconnect.
    expect(calls.some((c) => c.url.endsWith("/auth/sign-out"))).toBe(false);
  });

  it("reports no pendiUserId, rather than inventing one", async () => {
    // A device grant has no link row behind it. `"discord:123"` reads like an
    // id and is not one, which is worse than absent the moment anything keys a
    // cache or a log line by it.
    const store = new Map([
      ["discord:123", { token: "granted", expiresAtMs: Date.now() + 60_000 }],
    ]);
    const { impl } = fakeFetch({});
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });
    const res = await broker.resolve("discord", "123");
    expect(res.linked).toBe(true);
    expect((res as { pendiUserId?: string }).pendiUserId).toBeUndefined();
  });

  it("drops the grant on unlink and signs the session out", async () => {
    const store = new Map<string, { token: string; expiresAtMs: number }>([
      ["discord:123", { token: "granted", expiresAtMs: Date.now() + 60_000 }],
    ]);
    const { impl, calls } = fakeFetch({
      "POST /api/auth/sign-out": () => json({ ok: true }),
    });
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });

    await broker.unlink("discord", "123");
    expect(store.has("discord:123")).toBe(false);
    const out = calls.find((c) => c.url.endsWith("/auth/sign-out"));
    expect(out?.headers.get("authorization")).toBe("Bearer granted");
  });

  it("still forgets the grant when signing out fails", async () => {
    // Disconnect must mean disconnected locally even if the server is down —
    // that is what the person asked for.
    const store = new Map<string, { token: string; expiresAtMs: number }>([
      ["discord:1", { token: "t", expiresAtMs: Date.now() + 60_000 }],
    ]);
    const impl = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const broker = createDeviceAuthTokenBroker({
      apiBaseUrl: "https://pendi.test/api",
      fetch: impl,
      store: {
        get: async (k) => store.get(k) ?? null,
        set: async (k, v) => void store.set(k, v),
        delete: async (k) => void store.delete(k),
      },
    });
    await expect(broker.unlink("discord", "1")).resolves.toBeUndefined();
    expect(store.has("discord:1")).toBe(false);
  });
});
