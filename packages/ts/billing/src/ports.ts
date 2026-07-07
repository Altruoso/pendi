import Redis from "ioredis";
import type { AdminEvent, RealtimeEvent } from "@pendi/types";

/**
 * The two app-local seams `EntitlementService` needs but that cannot live in a
 * shared package: a short-TTL cache (Valkey/Redis) and the realtime push hub.
 * Each app binds a concrete impl to these DI tokens — for the cache, the product
 * API its own richer `CacheService`, the admin API the self-contained
 * `ValkeyBillingCache` shipped here; for realtime, both bind the RabbitMQ
 * `EventsPublisher` from `@pendi/events` (which fans emits out over the bus).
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

/**
 * The realtime seam the entitlement path calls after a change. `emitToUser`
 * pushes a coarse refresh cue to the affected user's SSE socket. `emitToAdmins`
 * is optional so the admin API's self-contained wiring (which has no admin SSE
 * of its own) can omit it; the product/admin `EventsPublisher` supplies it to
 * fan a billing/code change out to the admin dashboard. Both are fire-and-forget
 * and best-effort — a bus outage must never be load-bearing on a money path.
 */
export interface BillingRealtime {
  emitToUser(userId: string, event: RealtimeEvent): void;
  emitToAdmins?(event: AdminEvent): void;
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
