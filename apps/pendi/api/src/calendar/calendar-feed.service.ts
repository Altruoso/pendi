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

/** Per-token budget: generous for a real calendar client (which polls hourly),
 *  tight enough that the route can't be used to hammer the database. */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 20;

/** Days of overrides published around today — enough context for a subscriber
 *  to show recent history and the coming quarter. */
const PAST_DAYS = 30;
const FUTURE_DAYS = 90;

/** Sweep the in-memory maps when they grow past this; keeps a long-lived
 *  process from accumulating entries for tokens that stopped polling. */
const SWEEP_AT = 500;

interface CacheEntry {
  ics: string;
  expiresAt: number;
}

interface RateEntry {
  count: number;
  resetAt: number;
}

/** Signals the caller should answer 429 rather than render. */
export class FeedRateLimited extends Error {}

@Injectable()
export class CalendarFeedService {
  /** Keyed by USER, not token: the document is the same whichever token asked
   *  for it, so rotating doesn't need to bust anything. */
  private readonly cache = new Map<string, CacheEntry>();
  private readonly rate = new Map<string, RateEntry>();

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
   * @throws FeedRateLimited when this token is polling far above any real
   * calendar client's rate.
   */
  async renderByToken(token: string): Promise<string | null> {
    if (!token) return null;
    // Rate-limit BEFORE the lookup so an enumeration attempt can't use the DB
    // as its work engine either.
    this.charge(token);

    const userId = await this.feeds.byToken(token);
    if (!userId) return null;

    const cached = this.cache.get(userId);
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.ics;

    const ics = await this.render(userId);
    this.sweep(this.cache, (e) => e.expiresAt <= now);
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

  private charge(token: string): void {
    const now = Date.now();
    const entry = this.rate.get(token);
    if (!entry || entry.resetAt <= now) {
      this.sweep(this.rate, (e) => e.resetAt <= now);
      this.rate.set(token, { count: 1, resetAt: now + RATE_WINDOW_MS });
      return;
    }
    entry.count += 1;
    if (entry.count > RATE_MAX_PER_WINDOW) throw new FeedRateLimited();
  }

  private sweep<T>(map: Map<string, T>, expired: (v: T) => boolean): void {
    if (map.size < SWEEP_AT) return;
    for (const [k, v] of map) if (expired(v)) map.delete(k);
  }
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
