// The broker for everybody else: no secret, no privileged caller.
//
// The service secret is the instance operator's and is never shared — not with
// a partner, not on request (docs/BOT.md § "Third-party bots"). Somebody
// building their own bot against hosted Pendi uses the device-authorization
// flow instead, which is a better fit anyway: the person authorises the bot
// THEMSELVES, per account, in their own browser, and can revoke it like any
// other session. Nothing here can act for anyone who did not personally say
// yes, which is a stronger property than the secret path has.
//
// The shape (RFC 8628, via Better Auth):
//
//     POST /auth/device/code   → { device_code, user_code, verification_uri, … }
//     …the person opens the URI and types the code…
//     POST /auth/device/token  → { access_token }   (poll until then)

import type { ChatPlatformKind } from "@pendi/types";
import type { LinkResolution, TokenBroker } from "../ports";

/**
 * The fallback lifetime for a grant whose response did not say.
 *
 * Better Auth's token endpoint DOES return `expires_in`, and it reflects the
 * deployment's configured session length — so it is used whenever present. This
 * constant is only for a server that omits it.
 *
 * Substituting a flat thirty days for the real value was a bug worth naming: on
 * a self-host with seven-day sessions the store kept serving a token that died
 * on day seven for another twenty-three, and every command in that window
 * failed on a session the broker still believed in.
 */
const FALLBACK_SESSION_MS = 24 * 60 * 60 * 1000;

/** RFC 8628's default, used when the server does not send one. */
const DEFAULT_INTERVAL_SEC = 5;
/** Matches the API's `deviceAuthorization({ expiresIn: '10m' })`. */
const DEFAULT_EXPIRES_SEC = 600;

interface Grant {
  token: string;
  expiresAtMs: number;
}

interface PendingFlow {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAtMs: number;
  intervalMs: number;
  /** The running poll, so a second command doesn't start a second one. */
  poll: Promise<void>;
}

export interface DeviceAuthTokenBrokerOptions {
  /** The Pendi API root, e.g. `https://pendi.example/api`. Better Auth lives
   *  at `${apiBaseUrl}/auth`. */
  apiBaseUrl: string;
  fetch?: typeof fetch;
  /** Identifies your bot in the grant. Any stable string; it appears nowhere a
   *  user sees, and Pendi does not maintain a client registry. */
  clientId?: string;
  /** Where granted sessions live. Supply one backed by real storage if your
   *  bot restarts often — the default forgets every grant on restart, and
   *  every user has to re-authorise. */
  store?: DeviceGrantStore;
}

/**
 * Where a granted session is kept between commands.
 *
 * Deliberately its own tiny interface rather than the pending-action store:
 * these entries are long-lived credentials, not fifteen-minute scratch space,
 * and a bot that persists them wants to think about that separately.
 */
export interface DeviceGrantStore {
  get(key: string): Promise<{ token: string; expiresAtMs: number } | null>;
  set(
    key: string,
    value: { token: string; expiresAtMs: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

/** The default in-memory grant store. Fine for a long-running single process;
 *  forgets everything on restart. */
export class MemoryDeviceGrantStore implements DeviceGrantStore {
  private readonly map = new Map<string, Grant>();
  async get(key: string): Promise<Grant | null> {
    return this.map.get(key) ?? null;
  }
  async set(key: string, value: Grant): Promise<void> {
    this.map.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }
}

/**
 * Build the device-authorization broker.
 *
 * `resolve` never blocks on the person. It answers immediately — with a token
 * if one has been granted, otherwise with the URL and code to go and grant one
 * — while a poll runs in the background and picks the token up when they
 * finish. A bot that awaited the grant inline would hold a slash command open
 * for however long somebody takes to find their password.
 */
export function createDeviceAuthTokenBroker(
  opts: DeviceAuthTokenBrokerOptions,
): TokenBroker {
  const base = opts.apiBaseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? globalThis.fetch;
  const clientId = opts.clientId ?? "pendi-bot";
  const store = opts.store ?? new MemoryDeviceGrantStore();
  const pending = new Map<string, PendingFlow>();

  const key = (p: ChatPlatformKind, u: string) => `${p}:${u}`;

  async function authPost(path: string, body: unknown): Promise<Response> {
    return doFetch(`${base}/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  }

  /** Ask for a fresh device code and start polling for its grant. */
  async function startFlow(k: string): Promise<PendingFlow> {
    const res = await authPost("/device/code", { client_id: clientId });
    if (!res.ok) {
      throw new Error(
        `Pendi device-code request answered ${res.status} ${res.statusText}`,
      );
    }
    const body = (await res.json()) as {
      device_code: string;
      user_code: string;
      verification_uri?: string;
      verification_uri_complete?: string;
      interval?: number;
      expires_in?: number;
    };

    const intervalMs = (body.interval ?? DEFAULT_INTERVAL_SEC) * 1000;
    const expiresAtMs =
      Date.now() + (body.expires_in ?? DEFAULT_EXPIRES_SEC) * 1000;

    const flow: PendingFlow = {
      deviceCode: body.device_code,
      userCode: body.user_code,
      // Prefer the pre-filled URL: it saves the person retyping the code, and
      // the code is shown alongside anyway for the case where it doesn't work.
      verificationUri:
        body.verification_uri_complete ??
        body.verification_uri ??
        `${base}/auth/device`,
      expiresAtMs,
      intervalMs,
      poll: Promise.resolve(),
    };
    flow.poll = pollFor(k, flow);
    pending.set(k, flow);
    return flow;
  }

  /**
   * Poll the token endpoint until the person approves, denies, or the code
   * lapses.
   *
   * `slow_down` widens the interval permanently for this flow, per RFC 8628 —
   * the server is telling us we are asking too often, and resetting the
   * interval on the next tick would ignore it.
   */
  async function pollFor(k: string, flow: PendingFlow): Promise<void> {
    let intervalMs = flow.intervalMs;
    for (;;) {
      if (Date.now() > flow.expiresAtMs) break;
      await sleep(intervalMs);
      if (pending.get(k) !== flow) return; // superseded by a newer flow
      try {
        const res = await authPost("/device/token", {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: flow.deviceCode,
          client_id: clientId,
        });
        const body = (await res.json().catch(() => null)) as {
          access_token?: string;
          expires_in?: number;
          error?: string;
        } | null;

        if (body?.access_token) {
          // Use the lifetime the server actually stated. It knows its own
          // session length; we do not.
          const ttlMs =
            typeof body.expires_in === "number" && body.expires_in > 0
              ? body.expires_in * 1000
              : FALLBACK_SESSION_MS;
          await store.set(k, {
            token: body.access_token,
            expiresAtMs: Date.now() + ttlMs,
          });
          break;
        }
        if (body?.error === "slow_down") intervalMs += 5000;
        else if (body?.error === "expired_token") break;
        else if (body?.error === "access_denied") break;
        // authorization_pending, or anything unrecognised → keep waiting.
      } catch {
        // A transient network failure is not a denial; keep waiting until the
        // code's own expiry ends the loop.
      }
    }
    if (pending.get(k) === flow) pending.delete(k);
  }

  return {
    async resolve(platform, platformUserId): Promise<LinkResolution> {
      const k = key(platform, platformUserId);
      const grant = await store.get(k);
      if (grant && grant.expiresAtMs > Date.now()) {
        // No `pendiUserId`: a device grant is a plain user session with no link
        // row behind it, so this broker genuinely does not know the Pendi id.
        // It used to report `"discord:123"` — a synthetic string that reads
        // like an id and is not one, which is worse than absent because it
        // would key a cache or a log line under something no other surface
        // agrees with. Likewise no `timezone`: the pipeline falls through to
        // `profile.location.timezone`, which is the right source here anyway.
        return {
          linked: true,
          token: grant.token,
          expiresAt: new Date(grant.expiresAtMs).toISOString(),
        };
      }

      // Reuse a live flow rather than burning a second code on every command —
      // otherwise a person who runs /day twice gets two different codes and
      // neither of the ones they are looking at still works.
      const live = pending.get(k);
      const flow =
        live && live.expiresAtMs > Date.now() ? live : await startFlow(k);

      return {
        linked: false,
        linkUrl: flow.verificationUri,
        userCode: flow.userCode,
      };
    },

    /** The grant we were holding is dead — drop it so the next command starts
     *  a fresh device code instead of re-presenting a token the server has
     *  already refused. Deliberately NOT a sign-out: the person did not ask to
     *  disconnect, and their session may have died for reasons of its own. */
    async invalidate(platform, platformUserId): Promise<void> {
      const k = key(platform, platformUserId);
      await store.delete(k);
      pending.delete(k);
    },

    async unlink(platform, platformUserId): Promise<void> {
      const k = key(platform, platformUserId);
      const grant = await store.get(k);
      await store.delete(k);
      pending.delete(k);
      // Best effort: end the session server-side too, so "disconnect" means
      // disconnected rather than "this bot stopped looking". A failure here is
      // not surfaced — the local grant is already gone, which is what the
      // person asked for.
      if (grant) {
        try {
          await doFetch(`${base}/auth/sign-out`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${grant.token}`,
              "content-type": "application/json",
            },
            body: "{}",
          });
        } catch {
          /* already local-only; nothing useful to say */
        }
      }
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
