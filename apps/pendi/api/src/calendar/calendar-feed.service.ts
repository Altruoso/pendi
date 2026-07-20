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
 * after which their UNRESOLVED lookups are refused without touching the
 * database.
 *
 * A spent miss budget must never refuse a request whose token is known to
 * resolve. Legitimate subscribers share addresses with each other — a company
 * NAT, or the shared egress ranges the big fetchers use — and one dead
 * subscription there (user A rotated; their client keeps polling the old URL
 * and 404ing) would otherwise burn the budget for everyone behind that address
 * and 429 their calendars too. See {@link SEEN_TTL_MS}.
 */
const RATE_MAX_MISSES_PER_WINDOW = 10;

/**
 * How long a token that resolved is remembered as resolvable. This is what lets
 * the miss budget gate only the lookups that are ABOUT to miss: a token in this
 * set is still looked up for real (so a rotation takes effect immediately — the
 * lookup misses, charges a miss, and drops it from the set), it is merely
 * exempt from being turned away by a budget that somebody else's dead
 * subscription spent.
 *
 * It cannot help an enumerator: entries only ever get here by resolving, so a
 * caller walking the token space never has one.
 */
const SEEN_TTL_MS = 30 * 60_000;
const SEEN_MAX_TOKENS = 4096;

/**
 * Hard ceilings on the in-memory maps. Every write evicts the oldest entry once
 * the map is full, so a flood of distinct keys costs O(1) per request and can
 * neither exhaust memory nor turn a write into a full scan.
 */
const RATE_MAX_KEYS = 4096;
const CACHE_MAX_USERS = 2048;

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
  /** Tokens observed to resolve recently, and until when — see SEEN_TTL_MS.
   *  Exempts a real subscriber from a miss budget somebody else spent. */
  private readonly seen = new BoundedMap<number>(SEEN_MAX_TOKENS);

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

    // The miss budget gates only lookups that have no reason to resolve. A
    // token we've recently seen resolve is still looked up for real — so a
    // rotation revokes instantly — it just isn't turned away by a budget spent
    // by some other subscriber behind the same address. Without this split, one
    // dead subscription polling from a shared egress range would 429 every
    // valid feed behind it.
    if (!this.recentlyResolved(token) && this.missBudgetSpent(clientKey)) {
      throw new FeedRateLimited();
    }

    const userId = await this.feeds.byToken(token);
    if (!userId) {
      // A miss is the signature of enumeration — a real subscriber holds a
      // token that resolves. Charging it separately lets the miss budget stay
      // strict without throttling anybody legitimate. Drop any stale exemption:
      // a rotated-away token stops being trusted on its first miss.
      this.seen.delete(token);
      this.chargeMiss(clientKey);
      return null;
    }
    this.seen.set(token, Date.now() + SEEN_TTL_MS);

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

  /** Charge one request against the volume budget. This one applies to every
   *  caller alike: it is about load, not about intent. */
  private charge(clientKey: string): void {
    const now = Date.now();
    const entry = this.bucket(clientKey, now);
    entry.count += 1;
    if (entry.count > RATE_MAX_PER_WINDOW) throw new FeedRateLimited();
  }

  /** Whether this client has burned its unknown-token budget this window. The
   *  caller applies it only to a lookup with no reason to resolve, so a spent
   *  enumerator stops reaching the DB while real subscribers behind the same
   *  address keep being served. */
  private missBudgetSpent(clientKey: string): boolean {
    return (
      this.bucket(clientKey, Date.now()).misses >= RATE_MAX_MISSES_PER_WINDOW
    );
  }

  private chargeMiss(clientKey: string): void {
    this.bucket(clientKey, Date.now()).misses += 1;
  }

  /** Whether this token resolved recently enough to skip the miss gate. */
  private recentlyResolved(token: string): boolean {
    const until = this.seen.get(token);
    if (until === undefined) return false;
    if (until <= Date.now()) {
      this.seen.delete(token);
      return false;
    }
    return true;
  }
}

/**
 * The identity a rate budget is charged to: `x-real-ip`, the one client-address
 * header this stack trusts, falling back to the socket peer when nothing set it.
 *
 * `x-real-ip` and NOT `x-forwarded-for`, for the reason spelled out at
 * docker/dev/nginx.conf: our proxy sets `X-Real-IP $remote_addr`, which
 * OVERWRITES whatever the client sent, while `X-Forwarded-For` is
 * `$proxy_add_x_forwarded_for` — it APPENDS to the client's value, so its first
 * hop is attacker-controlled and rotating it per request would mint unlimited
 * fresh limiter keys. This is also the header the rest of the API is pinned to
 * (better-auth's `ipAddressHeaders`, auth.module.ts), so the feed does not get
 * its own notion of who a caller is.
 *
 * The socket fallback is NOT a substitute behind a proxy — it is nginx's own
 * container address for every request on earth, i.e. one shared bucket — which
 * is exactly why the miss budget below may never refuse a request that
 * resolved. It is correct only for a direct-to-node deployment, where it is the
 * real peer and cannot be spoofed.
 *
 * An empty key is fine and still limits: everything unattributable simply
 * shares one bucket.
 */
export function clientKeyFrom(req: Request): string {
  const real = String(req.headers['x-real-ip'] ?? '')
    .split(',')[0]
    ?.trim();
  if (real) return real;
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
