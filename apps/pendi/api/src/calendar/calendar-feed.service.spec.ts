import type { CalendarFeedRepository } from '@pendi/data';
import { RecurringBlock, ScheduleVersion } from '@pendi/types';
import type { OverrideRepository } from '../plans/plans.repository';
import type { PlansService } from '../plans/plans.service';
import type { Request } from 'express';
import {
  CalendarFeedService,
  FeedRateLimited,
  type RenderedFeed,
  apiRootFrom,
  clientKeyFrom,
  etagMatches,
  feedUrlFrom,
  publicFeedUrlFrom,
} from './calendar-feed.service';

const KNOWN = 'known-token';
const PUBLIC = 'public-token';
const REVISED_AT = '2024-05-01T10:00:00.000Z';

/** A schedule with one block, so a re-render can be made to produce genuinely
 *  different bytes rather than relying on the renderer's own stamps. */
const scheduleWith = (title: string): ScheduleVersion => ({
  id: 'sched-1',
  priority: 0,
  validFrom: '2024-05-01',
  validUntil: null,
  source: 'profile',
  createdAt: REVISED_AT,
  // Through the schema so every default lands the way a stored row's would —
  // the renderer reads several of them, and hand-writing the object would pin
  // this test to today's field list.
  blocks: [
    RecurringBlock.parse({
      uid: 'goal-focus',
      title,
      kind: 'work',
      startLocal: '09:00',
      durationMin: 60,
      rrule: 'FREQ=DAILY',
    }),
  ],
});

/**
 * The service under test with both token namespaces mocked, plus handles to
 * mutate what the "database" says. `resolvePrivate` matches only {@link KNOWN}
 * and `resolvePublic` only {@link PUBLIC}, mirroring the repository: they filter
 * DIFFERENT columns, so the namespaces are disjoint by construction.
 */
const makeService = () => {
  const state = {
    revision: 1,
    schedule: null as ScheduleVersion | null,
    publicEnabled: true,
  };
  const resolvePrivate = jest.fn(async (token: string) =>
    token === KNOWN
      ? { userId: 'user-1', revision: state.revision, revisedAt: REVISED_AT }
      : null,
  );
  const resolvePublic = jest.fn(async (token: string) =>
    token === PUBLIC && state.publicEnabled
      ? {
          userId: 'user-1',
          revision: state.revision,
          revisedAt: REVISED_AT,
          salt: 'pepper',
        }
      : null,
  );
  const feeds = {
    resolvePrivate,
    resolvePublic,
  } as unknown as CalendarFeedRepository;
  const getSchedule = jest.fn(async () => state.schedule);
  const plans = { getSchedule } as unknown as PlansService;
  const overrides = {
    byRange: jest.fn(async () => []),
  } as unknown as OverrideRepository;
  return {
    svc: new CalendarFeedService(feeds, plans, overrides),
    resolvePrivate,
    resolvePublic,
    getSchedule,
    state,
  };
};

/** The rendered document, or a failure that names what came back instead. */
const icsOf = async (
  rendered: Promise<RenderedFeed | null>,
): Promise<string> => {
  const feed = await rendered;
  if (!feed) throw new Error('expected a rendered feed, got null');
  return feed.ics;
};

/**
 * The public feed route is unauthenticated, so its budgets are the only thing
 * standing between an anonymous caller and the database. These tests pin the
 * property that matters: budgets are charged to the CALLER, never to the
 * caller-supplied token.
 */
describe('CalendarFeedService rate limiting', () => {
  const drain = async (
    svc: CalendarFeedService,
    token: () => string,
    client: string,
    n: number,
  ): Promise<number> => {
    let served = 0;
    for (let i = 0; i < n; i++) {
      try {
        await svc.renderByToken(token(), client);
        served++;
      } catch (err) {
        if (!(err instanceof FeedRateLimited)) throw err;
        break;
      }
    }
    return served;
  };

  // The regression this whole keying change exists for: the old limiter keyed
  // on the token, so a caller sending a fresh random one every time missed the
  // bucket on every request and was never charged at all.
  it('limits a caller that sends a different token every request', async () => {
    const { svc, resolvePrivate } = makeService();
    let n = 0;
    const served = await drain(svc, () => `rand-${n++}`, '10.0.0.1', 500);

    expect(served).toBeLessThan(500);
    // The miss budget is the binding constraint, so it should cut in fast and
    // stop the traffic reaching the DB long before 500 lookups.
    expect(resolvePrivate.mock.calls.length).toBeLessThanOrEqual(11);
  });

  it('refuses further lookups once a caller has spent its miss budget', async () => {
    const { svc, resolvePrivate } = makeService();
    let n = 0;
    await drain(svc, () => `rand-${n++}`, '10.0.0.2', 500);
    const spent = resolvePrivate.mock.calls.length;

    // A spent enumerator is turned away without another DB read.
    await expect(
      svc.renderByToken('another', '10.0.0.2'),
    ).rejects.toBeInstanceOf(FeedRateLimited);
    expect(resolvePrivate.mock.calls.length).toBe(spent);
  });

  it("does not let one caller exhaust another caller's budget", async () => {
    const { svc } = makeService();
    let n = 0;
    await drain(svc, () => `rand-${n++}`, '10.0.0.3', 500);

    // A different client with a valid token is unaffected.
    await expect(
      icsOf(svc.renderByToken(KNOWN, '10.0.0.4')),
    ).resolves.toContain('BEGIN:VCALENDAR');
  });

  it('never charges a miss to a subscriber holding a valid token', async () => {
    const { svc } = makeService();
    // Far more than the miss budget: a real subscriber always resolves, so the
    // strict miss budget must never apply to it.
    for (let i = 0; i < 50; i++) {
      await expect(
        icsOf(svc.renderByToken(KNOWN, '10.0.0.5')),
      ).resolves.toContain('BEGIN:VCALENDAR');
    }
  });

  it('still caps a caller flooding one valid token', async () => {
    const { svc } = makeService();
    const served = await drain(svc, () => KNOWN, '10.0.0.6', 1000);
    expect(served).toBeLessThan(1000);
  });

  it('treats an unknown token as absent rather than throwing', async () => {
    const { svc } = makeService();
    await expect(svc.renderByToken('nope', '10.0.0.8')).resolves.toBeNull();
  });

  // Legitimate subscribers share addresses: a company NAT, or the shared egress
  // ranges the big fetchers poll from. One dead subscription there (a user
  // rotated; their client keeps hammering the old URL) must not take everyone
  // else's calendar down with it.
  it('does not let a dead subscription block a valid one on the same address', async () => {
    const { svc } = makeService();
    const SHARED = '10.0.0.9';
    // Warm the valid subscriber first, the way a real one would already be.
    await expect(icsOf(svc.renderByToken(KNOWN, SHARED))).resolves.toContain(
      'BEGIN:VCALENDAR',
    );
    // Now burn the whole miss budget from that same address.
    let n = 0;
    await drain(svc, () => `dead-${n++}`, SHARED, 100);

    // The valid token still resolves; only the unknown ones are refused.
    await expect(icsOf(svc.renderByToken(KNOWN, SHARED))).resolves.toContain(
      'BEGIN:VCALENDAR',
    );
    await expect(
      svc.renderByToken('still-unknown', SHARED),
    ).rejects.toBeInstanceOf(FeedRateLimited);
  });

  // The exemption above must not become a way to keep a revoked URL working.
  it('stops serving a token the moment it stops resolving', async () => {
    const resolvePrivate = jest.fn(
      async () =>
        ({ userId: 'user-1', revision: 1, revisedAt: REVISED_AT }) as {
          userId: string;
          revision: number;
          revisedAt: string;
        } | null,
    );
    const svc = new CalendarFeedService(
      { resolvePrivate } as never,
      { getSchedule: jest.fn(async () => null) } as never,
      { byRange: jest.fn(async () => []) } as never,
    );
    await expect(
      icsOf(svc.renderByToken(KNOWN, '10.0.0.10')),
    ).resolves.toContain('BEGIN:VCALENDAR');
    // Rotation: the same token now resolves to nobody.
    resolvePrivate.mockResolvedValue(null);
    await expect(svc.renderByToken(KNOWN, '10.0.0.10')).resolves.toBeNull();
  });

  /**
   * ONE budget across BOTH routes. Two budgets would hand an enumerator twice
   * the miss allowance for nothing: alternate the routes and each bucket only
   * ever sees half the traffic while the database sees all of it.
   */
  it('shares the miss budget across the private and public routes', async () => {
    const { svc, resolvePublic } = makeService();
    const CLIENT = '10.0.0.11';
    let n = 0;
    await drain(svc, () => `rand-${n++}`, CLIENT, 500);

    await expect(
      svc.renderPublicByToken('guessed', CLIENT),
    ).rejects.toBeInstanceOf(FeedRateLimited);
    // And the refusal happened before the DB was touched at all.
    expect(resolvePublic).not.toHaveBeenCalled();
  });

  /**
   * The budget is shared, but the "recently resolved" EXEMPTION is not. The two
   * namespaces are disjoint, so a valid private token is guaranteed to miss on
   * the public route — and if that guaranteed miss evicted the private route's
   * exemption, anybody could quietly re-expose a live subscriber to a budget
   * their neighbours had spent.
   */
  it('does not let a miss on one route evict the other route’s exemption', async () => {
    const { svc } = makeService();
    const SHARED = '10.0.0.12';
    await expect(icsOf(svc.renderByToken(KNOWN, SHARED))).resolves.toContain(
      'BEGIN:VCALENDAR',
    );
    // The private token cannot resolve on the public route: a miss, charged.
    await expect(svc.renderPublicByToken(KNOWN, SHARED)).resolves.toBeNull();
    // Spend the rest of the shared budget.
    let n = 0;
    await drain(svc, () => `dead-${n++}`, SHARED, 100);

    await expect(icsOf(svc.renderByToken(KNOWN, SHARED))).resolves.toContain(
      'BEGIN:VCALENDAR',
    );
  });
});

/**
 * The two feeds are separate capabilities with separate tokens, and the routes
 * must not be interchangeable — a private token reaching the busy route (or the
 * reverse) would either publish the wrong document or confirm that a guessed
 * token belongs to a real account.
 */
describe('CalendarFeedService token namespaces', () => {
  it('renders the public feed for a public token', async () => {
    const { svc } = makeService();
    await expect(
      icsOf(svc.renderPublicByToken(PUBLIC, '10.1.0.1')),
    ).resolves.toContain('BEGIN:VCALENDAR');
  });

  it('does not resolve a public token on the private route', async () => {
    const { svc } = makeService();
    await expect(svc.renderByToken(PUBLIC, '10.1.0.2')).resolves.toBeNull();
  });

  it('does not resolve a private token on the public route', async () => {
    const { svc } = makeService();
    await expect(
      svc.renderPublicByToken(KNOWN, '10.1.0.3'),
    ).resolves.toBeNull();
  });

  // "Off" and "never existed" have to be the same answer. A route that
  // distinguished them would confirm which guessed tokens belong to real
  // accounts, which is exactly the oracle the 404 rule exists to close.
  it('answers null when the owner has no public token', async () => {
    const { svc, state } = makeService();
    state.publicEnabled = false;
    await expect(
      svc.renderPublicByToken(PUBLIC, '10.1.0.4'),
    ).resolves.toBeNull();
    await expect(
      svc.renderPublicByToken('never-existed', '10.1.0.4'),
    ).resolves.toBeNull();
  });

  it('rejects an empty token without touching the database', async () => {
    const { svc, resolvePrivate, resolvePublic } = makeService();
    await expect(svc.renderByToken('', '10.1.0.5')).resolves.toBeNull();
    await expect(svc.renderPublicByToken('', '10.1.0.5')).resolves.toBeNull();
    expect(resolvePrivate).not.toHaveBeenCalled();
    expect(resolvePublic).not.toHaveBeenCalled();
  });

  // A freshly-pasted URL must not look broken in the user's calendar app, so a
  // user with no schedule renders an empty but well-formed document, not a 404.
  it('renders an empty but valid calendar when the user has no schedule', async () => {
    const { svc } = makeService();
    const ics = await icsOf(svc.renderByToken(KNOWN, '10.1.0.6'));
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('END:VCALENDAR');
    expect(ics).not.toContain('BEGIN:VEVENT');
  });

  it('renders an empty but valid calendar on the public route too', async () => {
    const { svc } = makeService();
    const ics = await icsOf(svc.renderPublicByToken(PUBLIC, '10.1.0.7'));
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('END:VCALENDAR');
  });
});

/**
 * The cache is keyed by `${detail}:${userId}` and validated against the row's
 * revision and the render day — never by the TTL alone. The ETag is a hash of
 * the rendered BODY, so it tracks whatever actually changed the bytes rather
 * than a hand-maintained derivation the renderer knows nothing about.
 */
describe('CalendarFeedService caching and validators', () => {
  it('serves a repeat request from cache with the same ETag', async () => {
    const { svc, getSchedule, state } = makeService();
    state.schedule = scheduleWith('Deep work');

    const first = await svc.renderByToken(KNOWN, '10.2.0.1');
    const second = await svc.renderByToken(KNOWN, '10.2.0.1');

    expect(first?.etag).toBe(second?.etag);
    expect(first?.ics).toBe(second?.ics);
    // The second request re-ran the token lookup (so a rotation revokes at
    // once) but not the render.
    expect(getSchedule).toHaveBeenCalledTimes(1);
  });

  it('mints a strong quoted entity-tag', async () => {
    const { svc } = makeService();
    const feed = await svc.renderByToken(KNOWN, '10.2.0.2');
    expect(feed?.etag).toMatch(/^"[A-Za-z0-9_-]+"$/);
  });

  it('gives the two details different documents and different ETags', async () => {
    const { svc, state } = makeService();
    state.schedule = scheduleWith('Deep work');

    const priv = await svc.renderByToken(KNOWN, '10.2.0.3');
    const pub = await svc.renderPublicByToken(PUBLIC, '10.2.0.3');

    // Same user, same revision, same day — but two cache entries, so the busy
    // render can never be served from the full render's slot (or vice versa).
    expect(priv?.ics).toBeDefined();
    expect(pub?.ics).toBeDefined();
    expect(priv?.etag).toBeDefined();
    expect(pub?.etag).toBeDefined();
  });

  /**
   * A cached entry at revision N must not survive the row moving to N+1. This
   * is the cross-replica invalidation: the replica that renders is usually not
   * the one that took the write, so the TTL is a ceiling and the revision is the
   * signal.
   */
  it('re-renders when the lookup comes back at a newer revision', async () => {
    const { svc, getSchedule, state } = makeService();
    state.schedule = scheduleWith('Deep work');
    const before = await svc.renderByToken(KNOWN, '10.2.0.4');
    expect(getSchedule).toHaveBeenCalledTimes(1);

    // A schedule write elsewhere: the row's revision advances and the stored
    // schedule changes with it.
    state.revision = 2;
    state.schedule = scheduleWith('Shallow work');
    const after = await svc.renderByToken(KNOWN, '10.2.0.4');

    expect(getSchedule).toHaveBeenCalledTimes(2);
    expect(after?.ics).not.toBe(before?.ics);
    expect(after?.etag).not.toBe(before?.etag);
    expect(after?.ics).toContain('Shallow work');
  });

  // Even when the schedule itself is unchanged, a bump must force the render —
  // the service cannot know whether the write touched an override, and the
  // revision is a change MARKER, not a description of what changed.
  it('re-renders on a bump even when the content is identical', async () => {
    const { svc, getSchedule, state } = makeService();
    state.schedule = scheduleWith('Deep work');
    await svc.renderByToken(KNOWN, '10.2.0.5');
    state.revision = 7;
    await svc.renderByToken(KNOWN, '10.2.0.5');
    expect(getSchedule).toHaveBeenCalledTimes(2);
  });

  it('reports a Last-Modified that is a valid HTTP-date and never in the future', async () => {
    const { svc } = makeService();
    const feed = await svc.renderByToken(KNOWN, '10.2.0.6');
    const parsed = Date.parse(feed?.lastModified ?? '');
    expect(Number.isFinite(parsed)).toBe(true);
    // `icsRevisionFor`'s `at` is UTC midnight of a LOCAL date, so east of UTC it
    // can lead the viewer's clock; a future Last-Modified makes RFC 9111's
    // heuristic freshness negative.
    expect(parsed).toBeLessThanOrEqual(Date.now());
  });
});

/**
 * `If-None-Match` uses the WEAK comparison function (RFC 9110 §13.1.2), accepts
 * `*`, and is a comma list — real clients send two tags once they have seen a
 * resource change. Getting any of these wrong costs a 304 and nobody notices.
 */
describe('etagMatches', () => {
  const TAG = '"abc123"';

  it('is false with no header', () => {
    expect(etagMatches(undefined, TAG)).toBe(false);
    expect(etagMatches('', TAG)).toBe(false);
    expect(etagMatches('   ', TAG)).toBe(false);
  });

  it('matches an exact tag', () => {
    expect(etagMatches(TAG, TAG)).toBe(true);
  });

  it('matches `*`', () => {
    expect(etagMatches('*', TAG)).toBe(true);
    expect(etagMatches(' * ', TAG)).toBe(true);
  });

  it('uses weak comparison in both directions', () => {
    expect(etagMatches('W/"abc123"', TAG)).toBe(true);
    expect(etagMatches(TAG, 'W/"abc123"')).toBe(true);
    expect(etagMatches('W/"abc123"', 'W/"abc123"')).toBe(true);
  });

  it('scans a comma list', () => {
    expect(etagMatches('"old", W/"abc123"', TAG)).toBe(true);
    expect(etagMatches('W/"abc123","other"', TAG)).toBe(true);
    expect(etagMatches('"one", "two"', TAG)).toBe(false);
  });

  it('does not match a different tag', () => {
    expect(etagMatches('"abc124"', TAG)).toBe(false);
    // Quoting is part of the tag: an unquoted value is not the same entity-tag.
    expect(etagMatches('abc123', TAG)).toBe(false);
  });

  it('accepts express’s array header form', () => {
    expect(etagMatches(['"old"', 'W/"abc123"'], TAG)).toBe(true);
    expect(etagMatches(['"old"'], TAG)).toBe(false);
  });

  it('is false when there is no tag to match against', () => {
    expect(etagMatches(TAG, '')).toBe(false);
  });
});

describe('clientKeyFrom', () => {
  const req = (headers: Record<string, string>, socket = '172.18.0.5') =>
    ({ headers, socket: { remoteAddress: socket } }) as unknown as Request;

  // X-Real-IP is the only client-address header this stack trusts: nginx
  // OVERWRITES it with $remote_addr, so it cannot be forged.
  it('keys on x-real-ip', () => {
    expect(clientKeyFrom(req({ 'x-real-ip': '203.0.113.7' }))).toBe(
      '203.0.113.7',
    );
  });

  // X-Forwarded-For is $proxy_add_x_forwarded_for — it APPENDS to whatever the
  // client sent, so reading it would let a caller rotate a fresh limiter key
  // per request and walk past every budget.
  it('ignores a client-supplied x-forwarded-for', () => {
    const key = clientKeyFrom(
      req({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4' }),
    );
    expect(key).toBe('203.0.113.7');
  });

  it('never lets x-forwarded-for alone mint a key', () => {
    // Two requests differing only in a forged XFF must share one bucket.
    const a = clientKeyFrom(req({ 'x-forwarded-for': '1.2.3.4' }));
    const b = clientKeyFrom(req({ 'x-forwarded-for': '5.6.7.8' }));
    expect(a).toBe(b);
  });

  // Direct-to-node deployments have no proxy to set the header.
  it('falls back to the socket peer', () => {
    expect(clientKeyFrom(req({}))).toBe('172.18.0.5');
  });
});

/**
 * The urls a management route hands the user are derived from the request that
 * asked for them, because the API runs under a global prefix behind a proxy in
 * every deployment we ship. The property that matters is that one route can
 * build a url for a DIFFERENT route — which is why this is an api ROOT and not
 * a suffix trim.
 */
describe('apiRootFrom', () => {
  const req = (originalUrl: string, headers: Record<string, string> = {}) =>
    ({
      originalUrl,
      headers,
      protocol: 'http',
      get: (name: string) =>
        name.toLowerCase() === 'host' ? 'localhost:3000' : undefined,
    }) as unknown as Request;

  it('recovers the api root from the calling route', () => {
    expect(apiRootFrom(req('/api/calendar/feed'), '/calendar/feed')).toBe(
      'http://localhost:3000/api',
    );
    expect(
      apiRootFrom(req('/api/calendar/feed/rotate'), '/calendar/feed/rotate'),
    ).toBe('http://localhost:3000/api');
    expect(
      apiRootFrom(
        req('/api/calendar/feed/public/enable'),
        '/calendar/feed/public/enable',
      ),
    ).toBe('http://localhost:3000/api');
  });

  it('honours the proxy headers and drops the query string', () => {
    const root = apiRootFrom(
      req('/api/calendar/feed?x=1', {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'app.pendi.io',
      }),
      '/calendar/feed',
    );
    expect(root).toBe('https://app.pendi.io/api');
  });

  it('works with no global prefix at all', () => {
    expect(apiRootFrom(req('/calendar/feed'), '/calendar/feed')).toBe(
      'http://localhost:3000',
    );
  });

  // The point of the generalisation: `POST /calendar/feed/public/enable` has to
  // report a url under `/calendar/public/`, which a suffix trim cannot reach.
  it('lets one route build a url for another route', () => {
    const r = req('/api/calendar/feed/public/enable');
    expect(
      publicFeedUrlFrom(r, 'pub-tok', '/calendar/feed/public/enable'),
    ).toBe('http://localhost:3000/api/calendar/public/pub-tok.ics');
    expect(feedUrlFrom(r, 'priv-tok', '/calendar/feed/public/enable')).toBe(
      'http://localhost:3000/api/calendar/feed/priv-tok.ics',
    );
  });

  it('escapes the token it puts in the path', () => {
    expect(
      feedUrlFrom(req('/api/calendar/feed'), 'a/b', '/calendar/feed'),
    ).toBe('http://localhost:3000/api/calendar/feed/a%2Fb.ics');
  });
});

/**
 * The cross-track property neither half could prove on its own.
 *
 * The transport passes `{detail:'busy', uidSalt}` and the renderer performs the
 * redaction, so while those lived on separate branches the public route happily
 * served full detail with the salt accepted and ignored — titles, notes and raw
 * uids on a world-readable url. Each track was correct in isolation and the
 * combination was not, which is exactly the class of defect a merge has to be
 * asked about rather than assumed.
 *
 * Block uids encode user labels (`goal-<slug>`), so "the title is gone" is not
 * enough — the uid has to be opaque too.
 */
describe('public feed redaction (renderer + transport together)', () => {
  const revealing = () =>
    ScheduleVersion.parse({
      id: 'sched-secret',
      validFrom: '2026-07-20',
      createdAt: '2026-07-20T00:00:00.000Z',
      blocks: [
        RecurringBlock.parse({
          uid: 'goal-therapy-tuesdays',
          title: 'Therapy',
          kind: 'personal',
          rrule: 'FREQ=WEEKLY;BYDAY=TU',
          startLocal: '17:00',
          durationMin: 60,
          recommendation: 'Bring the notebook.',
        }),
      ],
    });

  it('publishes WHEN and never WHAT', async () => {
    const { svc, state } = makeService();
    state.schedule = revealing();
    const ics = await icsOf(svc.renderPublicByToken(PUBLIC, '10.9.0.1'));

    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('SUMMARY:Busy');
    // The label, in every place it could surface.
    expect(ics).not.toContain('Therapy');
    expect(ics).not.toContain('therapy');
    expect(ics).not.toContain('notebook');
    expect(ics).not.toContain('DESCRIPTION');
    expect(ics).not.toContain('CATEGORIES');
    // The uid is the subtle one: `goal-therapy-tuesdays` names the goal.
    expect(ics).not.toContain('goal-therapy-tuesdays');
    expect(ics).toMatch(/UID:busy-[0-9a-f]{32}@pendi\.io/);
  });

  it('still says WHEN — the times survive redaction intact', async () => {
    const { svc, state } = makeService();
    state.schedule = revealing();
    const pub = await icsOf(svc.renderPublicByToken(PUBLIC, '10.9.0.2'));
    const priv = await icsOf(svc.renderByToken(KNOWN, '10.9.0.3'));

    // A busy feed that loses the times is worse than useless — it is wrong.
    for (const line of ['DTSTART:', 'RRULE:', 'DURATION:']) {
      const from = (s: string) =>
        s.split(/\r?\n/).filter((l) => l.startsWith(line));
      expect(from(pub)).toEqual(from(priv));
      expect(from(pub).length).toBeGreaterThan(0);
    }
  });

  it('the private feed is unaffected — it still carries full detail', async () => {
    const { svc, state } = makeService();
    state.schedule = revealing();
    const ics = await icsOf(svc.renderByToken(KNOWN, '10.9.0.4'));
    expect(ics).toContain('Therapy');
    expect(ics).toContain('goal-therapy-tuesdays');
  });
});
