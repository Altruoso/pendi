import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { CalendarFeed, ScheduleVersion } from '@pendi/types';
import { CalendarFeedRepository } from '@pendi/data';
import { OverrideRepository } from '../plans/plans.repository';
import { PlansService, addDays, today } from '../plans/plans.service';
import { scheduleToICS } from '../plans/ics';

/**
 * How long a rendered feed is reused. The public route is UNAUTHENTICATED and
 * enumerable-in-principle, and subscription clients poll on their own schedule
 * (Google refetches on the order of hours, some clients far more eagerly), so
 * every fetch must be cheap. The render itself is two indexed reads — no plan
 * GENERATION, and emphatically no LLM call — and this cache flattens even that.
 */
const CACHE_TTL_MS = 5 * 60_000;

/**
 * The limiter is keyed by CLIENT, never by token. Keying on the token is
 * self-defeating: the token is supplied by the caller, so an enumeration
 * attempt sending a fresh random one per request misses the bucket every time
 * and is never charged at all — the exact traffic the limit exists to stop is
 * the only traffic that escapes it.
 */
const RATE_WINDOW_MS = 60_000;

/**
 * Requests per client per window. Deliberately generous: a real subscriber
 * polls hourly, but many of them arrive from ONE address — a company NAT, or
 * the shared egress ranges Google's and Apple's fetchers use — so a tight cap
 * here would have one user's calendar throttle another's.
 */
const RATE_MAX_PER_WINDOW = 120;

/**
 * Unknown-token lookups per client per window. This is the actual
 * anti-enumeration control, and it can afford to be strict because a legitimate
 * subscriber never misses: it holds a token that resolves. Someone walking the
 * token space misses every single time and runs out of budget almost at once,
 * after which their requests are refused without touching the database.
 */
const RATE_MAX_MISSES_PER_WINDOW = 10;

/**
 * Hard ceilings on the in-memory maps. Every write evicts the oldest entry once
 * the map is full, so a flood of distinct keys costs O(1) per request and can
 * neither exhaust memory nor turn a write into a full scan.
 */
const RATE_MAX_KEYS = 4096;
const CACHE_MAX_USERS = 2048;

/**
 * Whether an `X-Forwarded-For` hop may be believed when deriving the limiter
 * key. Off by default, and deliberately so: the header is client-supplied, so
 * trusting it unconditionally would let a single client mint a fresh limiter
 * key per request and walk straight past every budget above — reintroducing the
 * bypass this keying exists to close. Turn it on only where a proxy you control
 * rewrites the header (which is every hosted deployment); a direct-to-node
 * deployment must leave it off and key on the socket, which cannot be forged.
 *
 * Note this is a stricter bar than `feedUrlFrom` applies to the same family of
 * headers, and the asymmetry is intended: getting a displayed URL wrong is
 * cosmetic, getting a limiter key wrong is a bypass.
 */
const TRUST_FORWARDED_FOR = process.env.CALENDAR_FEED_TRUST_PROXY === 'true';

/** Days of overrides published around today — enough context for a subscriber
 *  to show recent history and the coming quarter. */
const PAST_DAYS = 30;
const FUTURE_DAYS = 90;

interface CacheEntry {
  ics: string;
  expiresAt: number;
}

interface RateEntry {
  count: number;
  misses: number;
  resetAt: number;
}

/**
 * A `Map` with a hard capacity that evicts its oldest entry on overflow.
 *
 * The point is the cost model, not the size: eviction is O(1) per write, so no
 * amount of unauthenticated traffic can make a write walk the map. The previous
 * "sweep when large" approach had the opposite property — within a single rate
 * window nothing is expired yet, so a sweep deleted nothing and the map kept
 * growing while every subsequent request re-scanned all of it.
 *
 * `Map` iterates in insertion order, so the first key is the oldest. Writes
 * re-insert, which makes eviction least-recently-WRITTEN; entries whose counts
 * are mutated in place keep their original position, which is what we want for
 * rate buckets (position tracks window age).
 */
class BoundedMap<V> {
  private readonly map = new Map<string, V>();

  constructor(private readonly cap: number) {}

  get(key: string): V | undefined {
    return this.map.get(key);
  }

  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.cap) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }
}

/** Signals the caller should answer 429 rather than render. */
export class FeedRateLimited extends Error {}

@Injectable()
export class CalendarFeedService {
  /** Keyed by USER, not token: the document is the same whichever token asked
   *  for it, so rotating doesn't need to bust anything. */
  private readonly cache = new BoundedMap<CacheEntry>(CACHE_MAX_USERS);
  /** Keyed by CLIENT — see the RATE_* constants for why not by token. */
  private readonly rate = new BoundedMap<RateEntry>(RATE_MAX_KEYS);

  constructor(
    private readonly feeds: CalendarFeedRepository,
    private readonly plans: PlansService,
    private readonly overrides: OverrideRepository,
  ) {}

  /** The user's feed row, minted on first read. */
  getOrCreate(userId: string): Promise<CalendarFeed> {
    return this.feeds.getOrCreate(userId);
  }

  /** Mint a fresh token — the revocation mechanism. Every existing subscriber
   *  stops resolving the moment this returns. */
  rotate(userId: string): Promise<CalendarFeed> {
    return this.feeds.rotate(userId);
  }

  /**
   * Render the calendar a token stands for, or `null` when the token is
   * unknown / rotated away. The caller answers 404 for `null` — never 401, and
   * never a distinguishable "that token existed once", because the token is the
   * whole credential and any difference in response is an oracle.
   *
   * `clientKey` identifies the CALLER (see {@link clientKeyFrom}) and is what
   * the budgets are charged against — the token cannot be, because the caller
   * chooses it.
   *
   * @throws FeedRateLimited when this client is polling far above any real
   * calendar client's rate, or is burning through unknown tokens.
   */
  async renderByToken(
    token: string,
    clientKey: string,
  ): Promise<string | null> {
    if (!token) return null;
    // Charge BEFORE the lookup so an enumeration attempt can't use the DB as
    // its work engine. This is only meaningful because the charge is keyed by
    // client: a per-token charge would never fire for exactly this traffic.
    this.charge(clientKey);

    const userId = await this.feeds.byToken(token);
    if (!userId) {
      // A miss is the signature of enumeration — a real subscriber holds a
      // token that resolves. Charging it separately lets the miss budget stay
      // strict without throttling anybody legitimate.
      this.chargeMiss(clientKey);
      return null;
    }

    const cached = this.cache.get(userId);
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.ics;

    const ics = await this.render(userId);
    this.cache.set(userId, { ics, expiresAt: now + CACHE_TTL_MS });
    return ics;
  }

  /** Read the stored schedule + overrides and lay them out as iCalendar. This
   *  never generates a plan — see the CACHE_TTL_MS note. */
  private async render(userId: string): Promise<string> {
    const from = today();
    const resolved = await this.plans.getSchedule(userId, from);
    // No schedule yet is not an error for a SUBSCRIBER: answering 404 would
    // leave a freshly-pasted URL looking broken in the user's calendar app
    // forever. An empty-but-valid calendar just fills in once they have a day.
    const schedule: ScheduleVersion = resolved ?? {
      id: 'empty',
      priority: 0,
      validFrom: from,
      validUntil: null,
      blocks: [],
      source: 'profile',
      createdAt: new Date().toISOString(),
    };
    const overrides = resolved
      ? await this.overrides.byRange(
          userId,
          addDays(from, -PAST_DAYS),
          addDays(from, FUTURE_DAYS),
        )
      : [];
    return scheduleToICS(schedule, overrides);
  }

  /** The client's bucket for this window, rolled over if the window elapsed. */
  private bucket(clientKey: string, now: number): RateEntry {
    const entry = this.rate.get(clientKey);
    if (entry && entry.resetAt > now) return entry;
    const fresh: RateEntry = {
      count: 0,
      misses: 0,
      resetAt: now + RATE_WINDOW_MS,
    };
    this.rate.set(clientKey, fresh);
    return fresh;
  }

  /** Charge one request, and refuse outright if this client has already spent
   *  its miss budget this window (so a spent enumerator stops reaching the DB
   *  at all, rather than being re-checked one lookup at a time). */
  private charge(clientKey: string): void {
    const now = Date.now();
    const entry = this.bucket(clientKey, now);
    entry.count += 1;
    if (
      entry.count > RATE_MAX_PER_WINDOW ||
      entry.misses >= RATE_MAX_MISSES_PER_WINDOW
    ) {
      throw new FeedRateLimited();
    }
  }

  private chargeMiss(clientKey: string): void {
    this.bucket(clientKey, Date.now()).misses += 1;
  }
}

/**
 * The identity a rate budget is charged to: the caller's address, preferring a
 * forwarded hop only where we've been told a proxy we control sets it (see
 * {@link TRUST_FORWARDED_FOR} — believing it by default would hand every client
 * an unlimited supply of fresh keys). Falls back to the socket address, which
 * is the peer we're actually talking to and cannot be spoofed.
 *
 * An empty key is fine and still limits: everything unattributable simply
 * shares one bucket.
 */
export function clientKeyFrom(req: Request): string {
  if (TRUST_FORWARDED_FOR) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')[0]
      ?.trim();
    if (fwd) return fwd;
  }
  return req.socket?.remoteAddress ?? req.ip ?? '';
}

/**
 * The absolute, ready-to-paste subscription URL for a token, derived from the
 * request that asked for it rather than a configured host — this API is served
 * under a global prefix and behind a proxy in every deployment we ship, and the
 * management route's own path already carries both. `stripSuffix` removes the
 * sub-path of the calling route (e.g. `/rotate`) so both management routes
 * produce the same base.
 */
export function feedUrlFrom(
  req: Request,
  token: string,
  stripSuffix = '',
): string {
  const first = (v: unknown): string =>
    String(v ?? '')
      .split(',')[0]
      ?.trim() ?? '';
  const proto = first(req.headers['x-forwarded-proto']) || req.protocol;
  const host = first(req.headers['x-forwarded-host']) || req.get('host') || '';
  let base = (req.originalUrl || '').split('?')[0] ?? '';
  if (stripSuffix && base.endsWith(stripSuffix)) {
    base = base.slice(0, -stripSuffix.length);
  }
  base = base.replace(/\/+$/, '');
  return `${proto}://${host}${base}/${encodeURIComponent(token)}.ics`;
}
