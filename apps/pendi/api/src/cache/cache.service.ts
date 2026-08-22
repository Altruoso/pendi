import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

/**
 * Key/value cache over Valkey (or Redis — same protocol), with an in-memory TTL
 * fallback when `VALKEY_URL`/`REDIS_URL` is unset or unreachable so dev and CI
 * keep working without the service.
 *
 * Best-effort throughout: every read answers null and every write gives up
 * quietly on a backend error, because nothing here may be load-bearing.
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
    // ioredis reconnects on its own; an unhandled 'error' would crash us first.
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
    // Opportunistic sweep: the fallback has no eviction of its own.
    if (this.memory.size > 5000) {
      const now = Date.now();
      for (const [k, e] of this.memory) {
        if (e.exp !== null && e.exp < now) this.memory.delete(k);
      }
    }
  }

  /** Atomic increment with a first-write TTL. Answers 0 on a backend error, so
   *  a cache outage never turns a protective rate-limit into a wall. */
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

  /** True only for the winner. A backend error reads as "lost", so see
   *  {@link tryAcquireLock} for a caller that must fail OPEN instead. */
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

  /** Like {@link setNx}, but tells a Valkey OUTAGE apart from genuine
   *  contention: `'unavailable'` means the caller should proceed WITHOUT the
   *  lock rather than treat an infra error as somebody else's turn. */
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
   * `GETDEL` — read and remove in ONE step, so exactly one caller consumes it.
   *
   * Better Auth's `consumeVerificationValue` prefers this and otherwise falls
   * back to an IN-PROCESS lock around get-then-delete, which serializes within
   * one Node process only: two replicas would both consume the same single-use
   * credential and both mint a session.
   */
  async getAndDelete(key: string): Promise<string | null> {
    if (this.redis) {
      try {
        return await this.redis.getdel(key);
      } catch {
        return null;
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
