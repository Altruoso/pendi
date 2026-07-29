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

/**
 * How long a rendered feed is reused. The public routes are UNAUTHENTICATED and
 * enumerable-in-principle, and subscription clients poll on their own schedule
 * (Google refetches on the order of hours, some clients far more eagerly), so
 * every fetch must be cheap. The render itself is two indexed reads — no plan
 * GENERATION, and emphatically no LLM call — and this cache flattens even that.
 *
 * The TTL is a ceiling, not the invalidation mechanism: an entry is also only
 * honoured while its `revision` and its `day` still match (see {@link
 * CacheEntry}), so an edit is visible on the next poll rather than up to five
 * minutes later.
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

/**
 * `createdAt` for the placeholder schedule a user with no plan renders as. Fixed
 * at the epoch rather than `now` ON PURPOSE: the ETag is a hash of the rendered
 * body, so any value that varies per render and reaches the renderer would make
 * two consecutive renders of an unchanged calendar differ and no conditional GET
 * could ever succeed. Today's renderer ignores this field; pinning it means it
 * stays safe to start reading.
 */
const EMPTY_SCHEDULE_CREATED_AT = new Date(0).toISOString();

/**
 * A rendered feed and the two validators the transport answers a conditional
 * GET with.
 *
 * Both are computed ONCE per render and cached with the body, so a 304 costs a
 * cache read and nothing else.
 */
export interface RenderedFeed {
  ics: string;
  /**
   * Strong, already-quoted entity-tag (RFC 9110 §8.8.3) — ready to hand
   * straight to `res.setHeader('ETag', …)`.
   */
  etag: string;
  /** HTTP-date, clamped to now — see {@link httpDateAtMost}. */
  lastModified: string;
}

/**
 * One cached document.
 *
 * `revision` AND `day` both have to match for a hit, and neither is redundant:
 *
 *  - `revision` is the only cross-replica change signal (it moves on every
 *    schedule/override write), so without it an edit would sit behind the TTL.
 *  - `day` matters because the body is NOT a pure function of the revision.
 *    {@link CalendarFeedService.render} windows overrides on `today() ± 30/90`
 *    and resolves the schedule AS OF today, so the document changes at midnight
 *    with no write anywhere — a ranged `ScheduleVersion` reaching its
 *    `validFrom`, or an override sliding in or out of the window. A
 *    revision-only check would serve yesterday's calendar until the TTL expired
 *    and, worse, hand back yesterday's ETag so a client that revalidated got a
 *    304 for a document that had genuinely changed.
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

/** What `resolvePrivate` hands back — derived from the repository so the two
 *  cannot drift, and so this file needs no new export from `@pendi/data`. */
type FeedResolution = NonNullable<
  Awaited<ReturnType<CalendarFeedRepository['resolvePrivate']>>
>;
/** The same for the public busy feed: `FeedResolution` plus the uid salt. */
type PublicFeedResolution = NonNullable<
  Awaited<ReturnType<CalendarFeedRepository['resolvePublic']>>
>;

/**
 * Everything that differs between the two feed routes, so the pipeline they
 * share (budgets, lookup, cache, render, ETag) exists exactly once.
 *
 * `options` is a FUNCTION of the resolution rather than a prebuilt object
 * because that is what makes the busy salt a compile-time guarantee: the public
 * route instantiates this at `R = PublicFeedResolution`, whose `salt` is
 * non-optional, so `{ detail: 'busy', uidSalt: r.salt }` type-checks with no
 * cast and no fallback. `ScheduleIcsOptions` is a discriminated union precisely
 * so there can be no code path that renders busy detail without one — publishing
 * raw block uids would leak `goal-<label-slug>` into a world-readable document,
 * which is the one thing the busy feed exists to prevent.
 */
interface FeedRoute<R extends FeedResolution> {
  detail: IcsDetail;
  resolve: (token: string) => Promise<R | null>;
  options: (resolution: R, revision: IcsRevision) => ScheduleIcsOptions;
}

@Injectable()
export class CalendarFeedService {
  /**
   * Keyed by `${detail}:${userId}`, NOT by token: the document is the same
   * whichever token asked for it, so rotating doesn't need to bust anything. The
   * detail prefix keeps the full and busy renderings of one user apart — they
   * are different documents with different uids.
   */
  private readonly cache = new BoundedMap<CacheEntry>(CACHE_MAX_USERS);
  /**
   * Keyed by CLIENT — see the RATE_* constants for why not by token.
   *
   * ONE map for BOTH public routes, deliberately. Separate budgets would hand an
   * enumerator twice the miss allowance for free: alternate `/calendar/feed` and
   * `/calendar/public` and each bucket only ever sees half the traffic, while
   * the database sees all of it.
   */
  private readonly rate = new BoundedMap<RateEntry>(RATE_MAX_KEYS);
  /**
   * Tokens observed to resolve recently, and until when — see SEEN_TTL_MS.
   * Exempts a real subscriber from a miss budget somebody else spent.
   *
   * Keyed by `${detail}:${token}`, unlike the budgets above. The two token
   * namespaces are disjoint by construction (`resolvePrivate` filters `token`,
   * `resolvePublic` filters `publicToken`), so a token that resolves on one
   * route is GUARANTEED to miss on the other — and a shared key would let that
   * guaranteed miss evict the exemption the other route had earned, quietly
   * re-exposing a live subscriber to a budget its neighbours spent. The budget
   * is shared because it measures load and intent; the exemption is per-route
   * because it records a fact about one namespace.
   */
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

  /** Mint a fresh PRIVATE token — the revocation mechanism. Every existing
   *  subscriber stops resolving the moment this returns. Leaves the public
   *  busy link alone; the two are independently rotatable. */
  rotate(userId: string): Promise<CalendarFeed> {
    return this.feeds.rotate(userId);
  }

  /** Switch the public busy-only link on. Idempotent — an already-on feed keeps
   *  its url, so a double tap never hands the user a different one. */
  enablePublic(userId: string): Promise<CalendarFeed> {
    return this.feeds.enablePublic(userId);
  }

  /** Switch it off. The token is UNSET, so the route has nothing to resolve and
   *  404s by construction rather than by remembering a WHERE clause. */
  disablePublic(userId: string): Promise<CalendarFeed> {
    return this.feeds.disablePublic(userId);
  }

  /** Fresh public token, same salt — subscribers get a new url without every
   *  event in their calendar changing identity. A no-op when the link is off. */
  rotatePublic(userId: string): Promise<CalendarFeed> {
    return this.feeds.rotatePublic(userId);
  }

  /**
   * Render the PRIVATE calendar a token stands for, or `null` when the token is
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
   * The same for the PUBLIC busy feed: same times, same recurrence, no titles.
   *
   * `null` covers three cases on purpose — unknown token, rotated-away token,
   * and a feed whose owner never switched the link on (or switched it back off).
   * They must stay indistinguishable: a response that said "off" rather than
   * "unknown" would confirm that a guessed token belonged to a real account, and
   * a 401 would do the same. `resolvePublic` returns null for all three, so the
   * route answers one 404.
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
   * The whole pipeline both public routes run: charge the budgets, resolve the
   * token, serve from cache when the revision and the day still match, otherwise
   * render and hash.
   *
   * ONE method rather than two near-copies because every property here is a
   * cross-route property. The budgets have to be charged from the same place to
   * be one budget; the miss gate has to sit before the same lookup on both; and
   * the cache/ETag rules only hold if neither route can quietly grow its own
   * variant of them.
   */
  private async resolveAndRender<R extends FeedResolution>(
    route: FeedRoute<R>,
    token: string,
    clientKey: string,
  ): Promise<RenderedFeed | null> {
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
    const seenKey = `${route.detail}:${token}`;
    if (!this.recentlyResolved(seenKey) && this.missBudgetSpent(clientKey)) {
      throw new FeedRateLimited();
    }

    const resolution = await route.resolve(token);
    if (!resolution) {
      // A miss is the signature of enumeration — a real subscriber holds a
      // token that resolves. Charging it separately lets the miss budget stay
      // strict without throttling anybody legitimate. Drop any stale exemption:
      // a rotated-away token stops being trusted on its first miss.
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

    // ALWAYS via icsRevisionFor, never straight from `revision`: it folds the
    // render day in, because a ranged ScheduleVersion reaching its validFrom
    // changes the document with no write at all, and a SEQUENCE that fails to
    // move there makes conforming clients discard the update (RFC 5546 §2.1.4).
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

  /** Read the stored schedule + overrides and lay them out as iCalendar. This
   *  never generates a plan — see the CACHE_TTL_MS note. */
  private async render(
    userId: string,
    from: string,
    opts: ScheduleIcsOptions,
  ): Promise<string> {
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

  /** Whether this route+token pair resolved recently enough to skip the miss
   *  gate. See {@link CalendarFeedService.seen} for why the route is in the key. */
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
 * The entity-tag for a rendered document: a hash of the BODY, quoted so it can
 * go straight into the header.
 *
 * HASHING THE BODY, not `(revision, day)`. A derived tag is tempting — it is
 * already in hand and costs no hashing — but it is only sound while the mapping
 * from those inputs to the bytes is frozen, and it isn't: `ics.ts` is under
 * active development, and a deploy that changes one line of the renderer would
 * have every subscriber's stored ETag still "match" and every calendar keep
 * serving the pre-deploy document until something happened to bump the revision.
 * Fixing that means hand-maintaining a format version in the tag and remembering
 * to bump it in a file that has no other reason to know ETags exist. Hashing the
 * output has no such coupling: if the bytes change, the tag changes, whatever
 * changed them.
 *
 * The cost is one sha256 over a few KB, and only on a cache MISS — the tag is
 * stored with the body, so the hot path (and every 304) never hashes anything.
 */
function etagOf(ics: string): string {
  return `"${createHash('sha256').update(ics, 'utf8').digest('base64url')}"`;
}

/**
 * `at` as an HTTP-date, never later than `now`.
 *
 * `icsRevisionFor` builds `at` as UTC midnight of the render DATE, and a render
 * date can be a LOCAL one (`/plans/:date.ics` takes it from the caller), so east
 * of UTC that instant leads the viewer's wall clock by their offset. A
 * `Last-Modified` in the future is not a cosmetic problem: RFC 9111 §4.2.2
 * derives heuristic freshness from `now - Last-Modified`, so a future value
 * yields a negative age and a client is entitled to treat the response as
 * already stale, or to reject it outright. Clamping costs nothing and the value
 * stays a correct lower bound on when the document last changed, which is all
 * the header promises.
 */
function httpDateAtMost(at: string, now: number): string {
  const ms = Date.parse(at);
  return new Date(Math.min(Number.isFinite(ms) ? ms : now, now)).toUTCString();
}

/** RFC 9110 §8.8.3.2 weak comparison: `W/"x"` and `"x"` are the same tag. */
const weakForm = (tag: string): string => tag.trim().replace(/^W\//, '');

/**
 * Does an `If-None-Match` header match the tag we would serve? (RFC 9110
 * §13.1.2.)
 *
 * Pure, and exported, because this is the one piece of conditional-GET logic
 * with edge cases worth pinning in a test rather than discovering in a client:
 *
 *  - `*` matches anything that exists;
 *  - the header is a COMMA LIST, which real clients send after they have seen a
 *    resource change (they keep both tags);
 *  - `If-None-Match` uses the WEAK comparison function, so `W/"x"` matches
 *    `"x"` — a proxy that rewrote a strong tag as weak must still get its 304.
 *
 * Splitting on `,` is exact for every tag Pendi mints (base64url contains no
 * comma) though not for the general grammar, where `etagc` admits one inside the
 * quotes. Nothing generates such a tag here, and the failure mode if something
 * ever did is a spurious 200, not a wrong body.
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

/** First value of a possibly-comma-joined proxy header. */
const firstHeader = (v: unknown): string =>
  String(v ?? '')
    .split(',')[0]
    ?.trim() ?? '';

/**
 * The absolute root every API route hangs off — `https://host/api` — recovered
 * from the request that is being served rather than from configuration. The API
 * runs under a global prefix and behind a proxy in every deployment we ship, and
 * the calling route's own `originalUrl` already carries both, so there is no
 * host to configure and nothing to keep in sync with the reverse proxy.
 *
 * `mountedAt` is the CALLING route's path below the prefix (`/calendar/feed`,
 * `/calendar/feed/public/enable`, …), which is removed to leave the root. That
 * is the whole reason this replaced a `stripSuffix` that only trimmed the last
 * segment: a management route has to be able to build a url for a DIFFERENT
 * route — `POST /calendar/feed/public/enable` reports a subscription url under
 * `/calendar/public/<token>.ics` — and trimming `/enable` leaves you inside
 * `/calendar/feed` with no way out of it.
 *
 * If `mountedAt` does not actually match the route (a rename that missed one
 * call site), the prefix is left in place and the url comes out visibly wrong
 * rather than subtly so — `…/api/calendar/feed/calendar/feed/<token>.ics`. The
 * management routes' tests are what keep the two in step.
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

/** The ready-to-paste PRIVATE subscription url for a token. `mountedAt` is the
 *  calling route's path — see {@link apiRootFrom}. */
export function feedUrlFrom(
  req: Request,
  token: string,
  mountedAt: string,
): string {
  return `${apiRootFrom(req, mountedAt)}/calendar/feed/${encodeURIComponent(token)}.ics`;
}

/** The ready-to-paste PUBLIC busy url for a public token. A different route
 *  from the private feed, which is exactly why {@link apiRootFrom} exists. */
export function publicFeedUrlFrom(
  req: Request,
  publicToken: string,
  mountedAt: string,
): string {
  return `${apiRootFrom(req, mountedAt)}/calendar/public/${encodeURIComponent(publicToken)}.ics`;
}
