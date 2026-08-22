import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { CalendarFeed, ScheduleVersion } from '@pendi/types';
import { CalendarFeedRepository } from '@pendi/data';
import { OverrideRepository } from '../plans/plans.repository';
import { PlansService, addDays, today } from '../plans/plans.service';
import {
  type IcsDetail,
  type IcsRevision,
  type ScheduleIcsOptions,
  icsRevisionFor,
  scheduleToICS,
} from '../plans/ics';

/** A ceiling, NOT the invalidation mechanism: an entry is honoured only while
 *  its `revision` and `day` still match (see {@link CacheEntry}), so an edit is
 *  visible on the next poll rather than up to five minutes later. */
const CACHE_TTL_MS = 5 * 60_000;

/**
 * The limiter is keyed by CLIENT, never by token. Keying on the token is
 * self-defeating: the caller supplies it, so an enumeration attempt sending a
 * fresh random one per request misses the bucket every time and is never charged
 * — the exact traffic the limit exists to stop is the only traffic that escapes.
 */
const RATE_WINDOW_MS = 60_000;

/** Deliberately generous: many real subscribers arrive from ONE address (a
 *  company NAT, the big fetchers' shared egress ranges), so a tight cap here
 *  would have one user's calendar throttle another's. */
const RATE_MAX_PER_WINDOW = 120;

/**
 * The actual anti-enumeration control, and it can afford to be strict because a
 * legitimate subscriber never misses: someone walking the token space misses
 * every time and is refused without touching the database.
 *
 * **A spent miss budget must never refuse a request whose token is known to
 * resolve.** One dead subscription behind a shared address — a rotated user
 * whose client keeps polling the old URL — would otherwise 429 every calendar
 * behind it. See {@link SEEN_TTL_MS}.
 */
const RATE_MAX_MISSES_PER_WINDOW = 10;

/**
 * How long a token that resolved is remembered as resolvable. A token in this
 * set is still looked up for REAL, so a rotation takes effect immediately; it is
 * merely exempt from a budget somebody else's dead subscription spent. It cannot
 * help an enumerator, since entries only ever get here by resolving.
 */
const SEEN_TTL_MS = 30 * 60_000;
const SEEN_MAX_TOKENS = 4096;

/** Every write evicts the oldest once full, so a flood of distinct keys costs
 *  O(1) per request and cannot turn a write into a full scan. */
const RATE_MAX_KEYS = 4096;
const CACHE_MAX_USERS = 2048;

const PAST_DAYS = 30;
const FUTURE_DAYS = 90;

/**
 * Fixed at the epoch rather than `now` ON PURPOSE: the ETag is a hash of the
 * rendered body, so any value that varies per render and reaches the renderer
 * would make two renders of an unchanged calendar differ and no conditional GET
 * could ever succeed. Today's renderer ignores it; pinning it keeps it safe to
 * start reading.
 */
const EMPTY_SCHEDULE_CREATED_AT = new Date(0).toISOString();

/** Both validators are computed ONCE per render and cached with the body, so a
 *  304 costs a cache read and nothing else. */
export interface RenderedFeed {
  ics: string;
  /** Strong, already-quoted entity-tag (RFC 9110 §8.8.3). */
  etag: string;
  /** HTTP-date, clamped to now — see {@link httpDateAtMost}. */
  lastModified: string;
}

/**
 * `revision` AND `day` both have to match for a hit, and neither is redundant.
 * `revision` is the only cross-replica change signal. `day` matters because the
 * body is NOT a pure function of the revision: overrides are windowed on
 * `today() ± 30/90` and the schedule resolves AS OF today, so the document
 * changes at midnight with no write anywhere — and a revision-only check would
 * hand back yesterday's ETag, 304-ing a document that genuinely changed.
 */
interface CacheEntry {
  ics: string;
  etag: string;
  lastModified: string;
  revision: number;
  day: string;
  expiresAt: number;
}

interface RateEntry {
  count: number;
  misses: number;
  resetAt: number;
}

/**
 * A `Map` with a hard capacity that evicts its oldest entry on overflow. The
 * point is the cost model: eviction is O(1) per write, so no amount of
 * unauthenticated traffic can make a write walk the map.
 *
 * Writes re-insert, so eviction is least-recently-WRITTEN; entries mutated in
 * place keep their position, which is what rate buckets want — position tracks
 * window age.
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

/** Derived from the repository so the two cannot drift. */
type FeedResolution = NonNullable<
  Awaited<ReturnType<CalendarFeedRepository['resolvePrivate']>>
>;
/** `FeedResolution` plus the uid salt. */
type PublicFeedResolution = NonNullable<
  Awaited<ReturnType<CalendarFeedRepository['resolvePublic']>>
>;

/**
 * Everything that differs between the two feed routes, so the pipeline they
 * share exists exactly once.
 *
 * **`options` is a FUNCTION of the resolution because that makes the busy salt a
 * COMPILE-TIME guarantee:** the public route instantiates at
 * `R = PublicFeedResolution`, whose `salt` is non-optional, and
 * `ScheduleIcsOptions` is a discriminated union, so no code path can render busy
 * detail without one. Raw block uids leak `goal-<label-slug>` into a
 * world-readable document, which is the one thing the busy feed prevents.
 */
interface FeedRoute<R extends FeedResolution> {
  detail: IcsDetail;
  resolve: (token: string) => Promise<R | null>;
  options: (resolution: R, revision: IcsRevision) => ScheduleIcsOptions;
}

@Injectable()
export class CalendarFeedService {
  /** Keyed by user, NOT token — the document is the same whichever token asked,
   *  so rotating busts nothing. The detail prefix keeps the full and busy
   *  renderings of one user apart; they have different uids. */
  private readonly cache = new BoundedMap<CacheEntry>(CACHE_MAX_USERS);
  /**
   * ONE map for BOTH public routes, deliberately: separate budgets would hand an
   * enumerator twice the miss allowance for free, since alternating the two
   * routes leaves each bucket seeing half the traffic while the database sees
   * all of it. Keyed by CLIENT — see the RATE_* constants.
   */
  private readonly rate = new BoundedMap<RateEntry>(RATE_MAX_KEYS);
  /**
   * Keyed PER ROUTE, unlike the budget above. The two token namespaces are
   * disjoint by construction, so a token that resolves on one route is
   * GUARANTEED to miss on the other, and a shared key would let that guaranteed
   * miss evict the exemption the other route earned. The budget is shared
   * because it measures load; the exemption is per-route because it records a
   * fact about one namespace.
   */
  private readonly seen = new BoundedMap<number>(SEEN_MAX_TOKENS);

  constructor(
    private readonly feeds: CalendarFeedRepository,
    private readonly plans: PlansService,
    private readonly overrides: OverrideRepository,
  ) {}

  getOrCreate(userId: string): Promise<CalendarFeed> {
    return this.feeds.getOrCreate(userId);
  }

  /** The revocation mechanism: every existing subscriber stops resolving the
   *  moment this returns. The public busy link is independently rotatable. */
  rotate(userId: string): Promise<CalendarFeed> {
    return this.feeds.rotate(userId);
  }

  /** Idempotent — an already-on feed keeps its url, so a double tap never hands
   *  the user a different one. */
  enablePublic(userId: string): Promise<CalendarFeed> {
    return this.feeds.enablePublic(userId);
  }

  /** The token is UNSET, so the route 404s by construction rather than by
   *  remembering a WHERE clause. */
  disablePublic(userId: string): Promise<CalendarFeed> {
    return this.feeds.disablePublic(userId);
  }

  /** Same SALT, so subscribers get a new url without every event in their
   *  calendar changing identity. A no-op when the link is off. */
  rotatePublic(userId: string): Promise<CalendarFeed> {
    return this.feeds.rotatePublic(userId);
  }

  /**
   * `null` for unknown and rotated-away alike. The caller answers 404 — never
   * 401, never a distinguishable "that token existed once", because the token is
   * the whole credential and any difference in response is an oracle.
   *
   * @throws FeedRateLimited
   */
  renderByToken(
    token: string,
    clientKey: string,
  ): Promise<RenderedFeed | null> {
    return this.resolveAndRender<FeedResolution>(
      {
        detail: 'full',
        resolve: (t) => this.feeds.resolvePrivate(t),
        options: (_resolution, revision) => ({ revision }),
      },
      token,
      clientKey,
    );
  }

  /**
   * The PUBLIC busy feed: same times, same recurrence, no titles.
   *
   * `null` covers unknown, rotated-away AND never-switched-on, which must stay
   * indistinguishable — a response saying "off" rather than "unknown" confirms
   * that a guessed token belongs to a real account.
   */
  renderPublicByToken(
    token: string,
    clientKey: string,
  ): Promise<RenderedFeed | null> {
    return this.resolveAndRender<PublicFeedResolution>(
      {
        detail: 'busy',
        resolve: (t) => this.feeds.resolvePublic(t),
        options: (resolution, revision) => ({
          detail: 'busy',
          uidSalt: resolution.salt,
          revision,
        }),
      },
      token,
      clientKey,
    );
  }

  /**
   * ONE method rather than two near-copies because every property here is a
   * CROSS-route property: the budgets are one budget only if charged from one
   * place, the miss gate must sit before the same lookup on both, and the
   * cache/ETag rules hold only while neither route grows its own variant.
   */
  private async resolveAndRender<R extends FeedResolution>(
    route: FeedRoute<R>,
    token: string,
    clientKey: string,
  ): Promise<RenderedFeed | null> {
    if (!token) return null;
    // BEFORE the lookup, so an enumeration attempt cannot use the DB as its work
    // engine — meaningful only because the charge is keyed by client.
    this.charge(clientKey);

    // Gates only lookups with no reason to resolve. A recently-seen token is
    // still looked up for real, so a rotation revokes instantly; it is just not
    // turned away by a budget another subscriber behind the same address spent.
    const seenKey = `${route.detail}:${token}`;
    if (!this.recentlyResolved(seenKey) && this.missBudgetSpent(clientKey)) {
      throw new FeedRateLimited();
    }

    const resolution = await route.resolve(token);
    if (!resolution) {
      // A rotated-away token stops being trusted on its first miss.
      this.seen.delete(seenKey);
      this.chargeMiss(clientKey);
      return null;
    }
    this.seen.set(seenKey, Date.now() + SEEN_TTL_MS);

    const { userId, revision } = resolution;
    const day = today();
    const now = Date.now();
    const cacheKey = `${route.detail}:${userId}`;
    const cached = this.cache.get(cacheKey);
    if (
      cached &&
      cached.expiresAt > now &&
      cached.revision === revision &&
      cached.day === day
    ) {
      return {
        ics: cached.ics,
        etag: cached.etag,
        lastModified: cached.lastModified,
      };
    }

    // ALWAYS via `icsRevisionFor`, never straight from `revision`: it folds the
    // render day in, and a SEQUENCE that fails to move when a ranged
    // ScheduleVersion reaches its validFrom makes conforming clients DISCARD the
    // update (RFC 5546 §2.1.4).
    const stamp = icsRevisionFor(resolution, day);
    const ics = await this.render(
      userId,
      day,
      route.options(resolution, stamp),
    );
    const etag = etagOf(ics);
    const lastModified = httpDateAtMost(stamp.at, now);
    this.cache.set(cacheKey, {
      ics,
      etag,
      lastModified,
      revision,
      day,
      expiresAt: now + CACHE_TTL_MS,
    });
    return { ics, etag, lastModified };
  }

  /** Never generates a plan: two indexed reads, no LLM call. */
  private async render(
    userId: string,
    from: string,
    opts: ScheduleIcsOptions,
  ): Promise<string> {
    const resolved = await this.plans.getSchedule(userId, from);
    // No schedule yet is not an error for a SUBSCRIBER: a 404 would leave a
    // freshly-pasted URL looking broken in their calendar app forever.
    const schedule: ScheduleVersion = resolved ?? {
      id: 'empty',
      priority: 0,
      validFrom: from,
      validUntil: null,
      blocks: [],
      source: 'profile',
      createdAt: EMPTY_SCHEDULE_CREATED_AT,
    };
    const overrides = resolved
      ? await this.overrides.byRange(
          userId,
          addDays(from, -PAST_DAYS),
          addDays(from, FUTURE_DAYS),
        )
      : [];
    return scheduleToICS(schedule, overrides, opts);
  }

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

  /** The volume budget applies to every caller alike: it is about load, not
   *  about intent. */
  private charge(clientKey: string): void {
    const now = Date.now();
    const entry = this.bucket(clientKey, now);
    entry.count += 1;
    if (entry.count > RATE_MAX_PER_WINDOW) throw new FeedRateLimited();
  }

  /** Applied only to a lookup with no reason to resolve, so a spent enumerator
   *  stops reaching the DB while real subscribers behind the same address keep
   *  being served. */
  private missBudgetSpent(clientKey: string): boolean {
    return (
      this.bucket(clientKey, Date.now()).misses >= RATE_MAX_MISSES_PER_WINDOW
    );
  }

  private chargeMiss(clientKey: string): void {
    this.bucket(clientKey, Date.now()).misses += 1;
  }

  /** See {@link CalendarFeedService.seen} for why the route is in the key. */
  private recentlyResolved(seenKey: string): boolean {
    const until = this.seen.get(seenKey);
    if (until === undefined) return false;
    if (until <= Date.now()) {
      this.seen.delete(seenKey);
      return false;
    }
    return true;
  }
}

/**
 * **A hash of the BODY, not of `(revision, day)`.** A derived tag is sound only
 * while the mapping from those inputs to the bytes is frozen, and it is not: a
 * deploy that changes one line of `ics.ts` would leave every subscriber's stored
 * ETag still matching and every calendar serving the pre-deploy document. The
 * alternative is hand-maintaining a format version in a file with no other
 * reason to know ETags exist.
 *
 * Costs one sha256 on a cache MISS only — the tag is stored with the body, so
 * the hot path and every 304 hash nothing.
 */
function etagOf(ics: string): string {
  return `"${createHash('sha256').update(ics, 'utf8').digest('base64url')}"`;
}

/**
 * `at` as an HTTP-date, never later than `now`.
 *
 * `icsRevisionFor` builds `at` as UTC midnight of the render DATE, which can be
 * a LOCAL one, so east of UTC it leads the viewer's wall clock. A future
 * `Last-Modified` is not cosmetic: RFC 9111 §4.2.2 derives heuristic freshness
 * from `now - Last-Modified`, so a client is entitled to treat the response as
 * already stale. Clamped, the value stays a correct lower bound, which is all
 * the header promises.
 */
function httpDateAtMost(at: string, now: number): string {
  const ms = Date.parse(at);
  return new Date(Math.min(Number.isFinite(ms) ? ms : now, now)).toUTCString();
}

/** RFC 9110 §8.8.3.2 weak comparison: `W/"x"` and `"x"` are the same tag. */
const weakForm = (tag: string): string => tag.trim().replace(/^W\//, '');

/**
 * RFC 9110 §13.1.2: `*` matches anything that exists, the header is a COMMA LIST
 * (real clients keep both tags across a change), and the comparison is WEAK, so
 * a proxy that rewrote a strong tag as `W/"x"` must still get its 304.
 *
 * Splitting on `,` is exact for every tag Pendi mints (base64url has no comma)
 * but not for the general grammar, where `etagc` admits one inside the quotes.
 * The failure mode if something ever minted such a tag is a spurious 200.
 */
export function etagMatches(
  ifNoneMatch: string | string[] | undefined,
  etag: string,
): boolean {
  if (!ifNoneMatch || !etag) return false;
  const header = (
    Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch
  ).trim();
  if (!header) return false;
  if (header === '*') return true;
  const target = weakForm(etag);
  if (!target) return false;
  return header.split(',').some((candidate) => weakForm(candidate) === target);
}

/**
 * The identity a rate budget is charged to.
 *
 * **`x-real-ip` and NOT `x-forwarded-for`:** nginx sets `X-Real-IP $remote_addr`,
 * OVERWRITING whatever the client sent, while `X-Forwarded-For` is
 * `$proxy_add_x_forwarded_for` — it APPENDS, so its first hop is
 * attacker-controlled and rotating it per request mints unlimited fresh limiter
 * keys. Same header the rest of the API is pinned to (better-auth's
 * `ipAddressHeaders`), so the feed has no separate notion of who a caller is.
 *
 * The socket fallback is NOT a substitute behind a proxy — it is nginx's own
 * container address for every request on earth — which is exactly why the miss
 * budget may never refuse a request that resolved.
 */
export function clientKeyFrom(req: Request): string {
  const real = String(req.headers['x-real-ip'] ?? '')
    .split(',')[0]
    ?.trim();
  if (real) return real;
  return req.socket?.remoteAddress ?? req.ip ?? '';
}

/** First value of a possibly-comma-joined proxy header. */
const firstHeader = (v: unknown): string =>
  String(v ?? '')
    .split(',')[0]
    ?.trim() ?? '';

/**
 * The absolute root every API route hangs off — `https://host/api` — recovered
 * from the request rather than from configuration, since `originalUrl` already
 * carries both the global prefix and the proxy's host.
 *
 * `mountedAt` is the CALLING route's whole path below the prefix, removed to
 * leave the root — not just its last segment, because a management route must be
 * able to build a url for a DIFFERENT route (`POST /calendar/feed/public/enable`
 * reports a url under `/calendar/public/…`).
 *
 * A `mountedAt` that does not match its route leaves the prefix in place, so the
 * url comes out visibly wrong (`…/api/calendar/feed/calendar/feed/…`) rather
 * than subtly so. The management routes' tests keep the two in step.
 */
export function apiRootFrom(req: Request, mountedAt: string): string {
  const proto = firstHeader(req.headers['x-forwarded-proto']) || req.protocol;
  const host =
    firstHeader(req.headers['x-forwarded-host']) || req.get('host') || '';
  let base = (req.originalUrl || '').split('?')[0] ?? '';
  base = base.replace(/\/+$/, '');
  const suffix = mountedAt.replace(/\/+$/, '');
  if (suffix && base.endsWith(suffix)) base = base.slice(0, -suffix.length);
  return `${proto}://${host}${base.replace(/\/+$/, '')}`;
}

/** `mountedAt` is the calling route's path — see {@link apiRootFrom}. */
export function feedUrlFrom(
  req: Request,
  token: string,
  mountedAt: string,
): string {
  return `${apiRootFrom(req, mountedAt)}/calendar/feed/${encodeURIComponent(token)}.ics`;
}

export function publicFeedUrlFrom(
  req: Request,
  publicToken: string,
  mountedAt: string,
): string {
  return `${apiRootFrom(req, mountedAt)}/calendar/public/${encodeURIComponent(publicToken)}.ics`;
}
