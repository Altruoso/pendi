import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/**
 * Key/value cache over Valkey (or Redis — same protocol) with an in-memory
 * TTL fallback when `VALKEY_URL`/`REDIS_URL` is unset or unreachable, so dev
 * and CI keep working without the service.
 *
 * Used for: Better Auth session reads (skip a SurrealDB round-trip per
 * request) and AI results that are expensive to recompute (the plan
 * copy-refinement, amenity enrichment) — the credit-burn protection.
 */
@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private redis: Redis | null = null;
  private readonly memory = new Map<
    string,
    { v: string; exp: number | null }
  >();

  constructor(private readonly config: ConfigService) {}

  /** "valkey" when the real backend is connected, else "in-memory". */
  get kind(): 'valkey' | 'in-memory' {
    return this.redis ? 'valkey' : 'in-memory';
  }

  async onModuleInit(): Promise<void> {
    const url =
      this.config.get<string>('VALKEY_URL') ||
      this.config.get<string>('REDIS_URL');
    if (!url) {
      this.logger.warn(
        'VALKEY_URL not set — using in-memory cache (fine for dev; sessions stay in SurrealDB).',
      );
      return;
    }
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      connectTimeout: 4000,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    // Don't let later blips crash the process; ioredis reconnects on its own.
    client.on('error', (err) =>
      this.logger.debug(`Valkey error: ${err.message}`),
    );
    try {
      await client.connect();
      await client.ping();
      this.redis = client;
      this.logger.log(`Cache: Valkey/Redis (${url}).`);
    } catch (err) {
      this.logger.error(
        `Valkey unreachable (${(err as Error).message}) — falling back to in-memory cache.`,
      );
      client.disconnect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }

  async get(key: string): Promise<string | null> {
    if (this.redis) {
      try {
        return await this.redis.get(key);
      } catch {
        return null; // cache is best-effort, never load-bearing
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
        if (ttlSec) await this.redis.set(key, value, 'EX', ttlSec);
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
    // Opportunistic sweep so the fallback can't grow unbounded.
    if (this.memory.size > 5000) {
      const now = Date.now();
      for (const [k, e] of this.memory) {
        if (e.exp !== null && e.exp < now) this.memory.delete(k);
      }
    }
  }

  /**
   * Atomic increment with a first-write TTL (per-minute burst counters). Best
   * effort: returns 0 if the backend errors so a cache outage never blocks a
   * request (the rate-limit is protective, not load-bearing).
   */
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
      this.memory.set(key, { v: '1', exp: now + ttlSec * 1000 });
      return 1;
    }
    const n = Number(hit.v) + 1;
    hit.v = String(n);
    return n;
  }

  /**
   * `SET key val NX EX ttl` — acquire a lock / claim a bucket exactly once
   * across replicas. Returns true only for the winner. Best-effort on the
   * in-memory fallback (single-process, so still correct there).
   */
  async setNx(key: string, value: string, ttlSec: number): Promise<boolean> {
    if (this.redis) {
      try {
        const r = await this.redis.set(key, value, 'EX', ttlSec, 'NX');
        return r === 'OK';
      } catch {
        return false;
      }
    }
    const now = Date.now();
    const hit = this.memory.get(key);
    if (hit && (hit.exp === null || hit.exp >= now)) return false;
    this.memory.set(key, { v: value, exp: now + ttlSec * 1000 });
    return true;
  }

  /**
   * Like {@link setNx} but distinguishes a Valkey OUTAGE from genuine contention,
   * so a caller can fail OPEN on infra errors instead of fail-closed. Returns
   * `'acquired'` (won the lock), `'held'` (someone else holds it), or
   * `'unavailable'` (Valkey errored — the caller should proceed without the lock).
   */
  async tryAcquireLock(
    key: string,
    ttlSec: number,
  ): Promise<'acquired' | 'held' | 'unavailable'> {
    if (this.redis) {
      try {
        const r = await this.redis.set(key, '1', 'EX', ttlSec, 'NX');
        return r === 'OK' ? 'acquired' : 'held';
      } catch {
        return 'unavailable';
      }
    }
    const now = Date.now();
    const hit = this.memory.get(key);
    if (hit && (hit.exp === null || hit.exp >= now)) return 'held';
    this.memory.set(key, { v: '1', exp: now + ttlSec * 1000 });
    return 'acquired';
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

  /**
   * `GETDEL` — read a key and remove it in ONE atomic step, so exactly one
   * caller can ever consume it.
   *
   * Better Auth's `consumeVerificationValue` prefers this on the secondary
   * storage and falls back to an IN-PROCESS lock around get-then-delete when
   * it's missing. That fallback serializes only within a single Node process,
   * so two API replicas could both consume the same single-use credential (a
   * verification claim, a one-time token) and both mint a session. Providing it
   * makes single-use hold across replicas.
   */
  async getAndDelete(key: string): Promise<string | null> {
    if (this.redis) {
      try {
        return await this.redis.getdel(key);
      } catch {
        return null; // cache is best-effort, never load-bearing
      }
    }
    const hit = this.memory.get(key);
    this.memory.delete(key);
    if (!hit) return null;
    if (hit.exp !== null && hit.exp < Date.now()) return null;
    return hit.v;
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (raw == null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  setJson(key: string, value: unknown, ttlSec?: number): Promise<void> {
    return this.set(key, JSON.stringify(value), ttlSec);
  }
}
