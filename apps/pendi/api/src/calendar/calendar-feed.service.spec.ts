import type { CalendarFeedRepository } from '@pendi/data';
import type { OverrideRepository } from '../plans/plans.repository';
import type { PlansService } from '../plans/plans.service';
import { CalendarFeedService, FeedRateLimited } from './calendar-feed.service';

/**
 * The public feed route is unauthenticated, so its budgets are the only thing
 * standing between an anonymous caller and the database. These tests pin the
 * property that matters: budgets are charged to the CALLER, never to the
 * caller-supplied token.
 */
describe('CalendarFeedService rate limiting', () => {
  const KNOWN = 'known-token';

  /** Counts DB lookups so "did this reach the database" is directly assertable. */
  const makeService = () => {
    const byToken = jest.fn(async (token: string) =>
      token === KNOWN ? 'user-1' : null,
    );
    const feeds = { byToken } as unknown as CalendarFeedRepository;
    const plans = {
      getSchedule: jest.fn(async () => null),
    } as unknown as PlansService;
    const overrides = {
      byRange: jest.fn(async () => []),
    } as unknown as OverrideRepository;
    return {
      svc: new CalendarFeedService(feeds, plans, overrides),
      byToken,
    };
  };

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
    const { svc, byToken } = makeService();
    let n = 0;
    const served = await drain(svc, () => `rand-${n++}`, '10.0.0.1', 500);

    expect(served).toBeLessThan(500);
    // The miss budget is the binding constraint, so it should cut in fast and
    // stop the traffic reaching the DB long before 500 lookups.
    expect(byToken.mock.calls.length).toBeLessThanOrEqual(11);
  });

  it('refuses further lookups once a caller has spent its miss budget', async () => {
    const { svc, byToken } = makeService();
    let n = 0;
    await drain(svc, () => `rand-${n++}`, '10.0.0.2', 500);
    const spent = byToken.mock.calls.length;

    // A spent enumerator is turned away without another DB read.
    await expect(
      svc.renderByToken('another', '10.0.0.2'),
    ).rejects.toBeInstanceOf(FeedRateLimited);
    expect(byToken.mock.calls.length).toBe(spent);
  });

  it("does not let one caller exhaust another caller's budget", async () => {
    const { svc } = makeService();
    let n = 0;
    await drain(svc, () => `rand-${n++}`, '10.0.0.3', 500);

    // A different client with a valid token is unaffected.
    await expect(svc.renderByToken(KNOWN, '10.0.0.4')).resolves.toEqual(
      expect.stringContaining('BEGIN:VCALENDAR'),
    );
  });

  it('never charges a miss to a subscriber holding a valid token', async () => {
    const { svc } = makeService();
    // Far more than the miss budget: a real subscriber always resolves, so the
    // strict miss budget must never apply to it.
    for (let i = 0; i < 50; i++) {
      await expect(svc.renderByToken(KNOWN, '10.0.0.5')).resolves.toContain(
        'BEGIN:VCALENDAR',
      );
    }
  });

  it('still caps a caller flooding one valid token', async () => {
    const { svc } = makeService();
    const served = await drain(svc, () => KNOWN, '10.0.0.6', 1000);
    expect(served).toBeLessThan(1000);
  });

  it('renders an empty but valid calendar when the user has no schedule', async () => {
    const { svc } = makeService();
    // A freshly-pasted URL must not look broken in the user's calendar app.
    await expect(svc.renderByToken(KNOWN, '10.0.0.7')).resolves.toContain(
      'END:VCALENDAR',
    );
  });

  it('treats an unknown token as absent rather than throwing', async () => {
    const { svc } = makeService();
    await expect(svc.renderByToken('nope', '10.0.0.8')).resolves.toBeNull();
  });
});
