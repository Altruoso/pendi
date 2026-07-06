import Redis from "ioredis";
import type { RealtimeEvent } from "@pendi/types";

/**
 * The two app-local seams `EntitlementService` needs but that cannot live in a
 * shared package: a short-TTL cache (Valkey/Redis) and the realtime push hub
 * (SSE, whose sockets are process-local). Each app binds a concrete impl to
 * these DI tokens — the product API its own richer `CacheService` + a realtime
 * publisher bridged to its SSE hub; the admin API the self-contained defaults
 * shipped here (`ValkeyBillingCache` / `ValkeyRealtimePublisher`).
 */
export const BILLING_CACHE = Symbol("BILLING_CACHE");
export const BILLING_REALTIME = Symbol("BILLING_REALTIME");

/**
 * The exact cache surface `EntitlementService` uses — a structural subset of the
 * product API's `CacheService`, so that class satisfies this port as-is. All
 * methods are best-effort (a cache outage must never be load-bearing).
 */
export interface BillingCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec?: number): Promise<void>;
  incr(key: string, ttlSec: number): Promise<number>;
  del(...keys: string[]): Promise<void>;
  /** `SET NX EX` that distinguishes contention (`held`) from a backend outage
   *  (`unavailable`), so the caller can fail OPEN on infra errors. */
  tryAcquireLock(
    key: string,
    ttlSec: number,
  ): Promise<"acquired" | "held" | "unavailable">;
}

/** The one realtime method the entitlement path calls after a change. */
export interface BillingRealtime {
  emitToUser(userId: string, event: RealtimeEvent): void;
}

/**
 * The Valkey pub/sub channel the realtime bridge uses. The admin API (a separate
 * process) PUBLISHES `{ userId, event }` here via `ValkeyRealtimePublisher`; the
 * product API's `RealtimeService` SUBSCRIBES and delivers to the user's local SSE
 * socket — the only way a cross-process entitlement change reaches an open client.
 */
export const REALTIME_EMIT_CHANNEL = "realtime:emit";

/** Wire shape published on {@link REALTIME_EMIT_CHANNEL}. */
export interface RealtimeEmitEnvelope {
  userId: string;
  event: RealtimeEvent;
}

/**
 * A self-contained {@link BillingCache} over Valkey/Redis with an in-memory TTL
 * fallback when no URL is configured — for the admin API, which has no
 * `CacheService` of its own. Uses the SAME `entitlement:<userId>` keys as the
 * product API's cache (one shared Valkey), so an admin write busts the exact key
 * the product API's `isAiEntitled` reads.
 */
export class ValkeyBillingCache implements BillingCache {
  private readonly redis: Redis | null;
  private readonly memory = new Map<
    string,
    { v: string; exp: number | null }
  >();

  constructor(url?: string | null) {
    this.redis = url
      ? new Redis(url, {
          lazyConnect: true,
          maxRetriesPerRequest: 2,
          connectTimeout: 4000,
          retryStrategy: (times) => Math.min(times * 500, 5000),
        })
      : null;
    // ioredis reconnects on its own; never let a blip crash the admin process.
    this.redis?.on("error", () => undefined);
  }

  async get(key: string): Promise<string | null> {
    if (this.redis) {
      try {
        return await this.redis.get(key);
      } catch {
        return null;
      }
    }
    const hit = this.memory.get(key);
    if (!hit) return null;
    if (hit.exp !== null && hit.exp < Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return hit.v;
  }

  async set(key: string, value: string, ttlSec?: number): Promise<void> {
    if (this.redis) {
      try {
        if (ttlSec) await this.redis.set(key, value, "EX", ttlSec);
        else await this.redis.set(key, value);
      } catch {
        /* best-effort */
      }
      return;
    }
    this.memory.set(key, {
      v: value,
      exp: ttlSec ? Date.now() + ttlSec * 1000 : null,
    });
  }

  async incr(key: string, ttlSec: number): Promise<number> {
    if (this.redis) {
      try {
        const n = await this.redis.incr(key);
        if (n === 1) await this.redis.expire(key, ttlSec);
        return n;
      } catch {
        return 0;
      }
    }
    const now = Date.now();
    const hit = this.memory.get(key);
    if (!hit || (hit.exp !== null && hit.exp < now)) {
      this.memory.set(key, { v: "1", exp: now + ttlSec * 1000 });
      return 1;
    }
    const n = Number(hit.v) + 1;
    hit.v = String(n);
    return n;
  }

  async del(...keys: string[]): Promise<void> {
    if (!keys.length) return;
    if (this.redis) {
      try {
        await this.redis.del(...keys);
      } catch {
        /* best-effort */
      }
      return;
    }
    for (const k of keys) this.memory.delete(k);
  }

  async tryAcquireLock(
    key: string,
    ttlSec: number,
  ): Promise<"acquired" | "held" | "unavailable"> {
    if (this.redis) {
      try {
        const r = await this.redis.set(key, "1", "EX", ttlSec, "NX");
        return r === "OK" ? "acquired" : "held";
      } catch {
        return "unavailable";
      }
    }
    const now = Date.now();
    const hit = this.memory.get(key);
    if (hit && (hit.exp === null || hit.exp >= now)) return "held";
    this.memory.set(key, { v: "1", exp: now + ttlSec * 1000 });
    return "acquired";
  }

  async close(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }
}

/**
 * A {@link BillingRealtime} that PUBLISHES `{ userId, event }` to
 * {@link REALTIME_EMIT_CHANNEL} instead of writing a socket directly — the
 * cross-process bridge. Bound in the admin API (whose process holds no SSE
 * sockets) and, when Valkey is configured, in the product API too (so its own
 * emits become replica-safe; the product's subscriber delivers them locally).
 * A no-op when no URL is set (best-effort; the cache bust still enforces no-AI).
 */
export class ValkeyRealtimePublisher implements BillingRealtime {
  private readonly redis: Redis | null;

  constructor(url?: string | null) {
    this.redis = url
      ? new Redis(url, {
          lazyConnect: true,
          maxRetriesPerRequest: 2,
          connectTimeout: 4000,
          retryStrategy: (times) => Math.min(times * 500, 5000),
        })
      : null;
    this.redis?.on("error", () => undefined);
  }

  emitToUser(userId: string, event: RealtimeEvent): void {
    if (!this.redis) return;
    const payload: RealtimeEmitEnvelope = { userId, event };
    // Fire-and-forget: realtime is best-effort, never load-bearing.
    void this.redis
      .publish(REALTIME_EMIT_CHANNEL, JSON.stringify(payload))
      .catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }
}
