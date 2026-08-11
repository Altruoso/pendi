import { CirclesService } from './circles.service';

/** What a captured `notifyUsers` call looks like, so assertions on the data
 *  bag stay typed rather than sinking to `never`. */
type PushCall = {
  ids: string[];
  payload: {
    title: string;
    body: string;
    data: Record<string, string | undefined>;
  };
  category: string;
};
/**
 * Who hears a circle notice. Every case here is about the audience, because
 * that is where these sends can do harm: a hangout that pages the whole circle
 * on every RSVP, or an invite that reaches someone who blocked the sender.
 */
describe('CirclesService plan-together + invite audiences', () => {
  const ORGANIZER = 'u-org';
  const MEMBERS = ['u-org', 'u-a', 'u-b', 'u-blocked'];

  const hangout = {
    id: 'h1',
    circle: 'c1',
    organizer: ORGANIZER,
    title: 'Board games',
    startLocal: '19:00',
    durationMin: 120,
    recurrence: { kind: 'once', date: '2026-08-01' },
    rsvps: MEMBERS.map((u) => ({
      user: u,
      status: u === ORGANIZER ? 'going' : 'pending',
    })),
    createdAt: '2026-07-01T00:00:00Z',
  };

  function build() {
    const calls: PushCall[] = [];
    const notifications = {
      notifyUsers: jest.fn(async (ids, payload, category) => {
        calls.push({ ids, payload, category });
      }),
    };
    const blocks = {
      // A real block pair between the organizer and u-blocked. The lookup is
      // relative to whoever asks, so it must answer symmetrically — that is
      // what makes the filter work no matter which of the two is acting.
      blockedEitherWayIds: jest.fn(async (uid: string) => {
        if (uid === ORGANIZER) return ['u-blocked'];
        if (uid === 'u-blocked') return [ORGANIZER];
        return [];
      }),
    };
    const users = {
      publicById: jest.fn(async (id: string) => ({ id, name: 'Sam' })),
    };
    const circles = {
      byId: jest.fn(async () => ({ id: 'c1', name: 'Sunday' })),
    };
    const members = {
      listByCircle: jest.fn(async () => MEMBERS.map((u) => ({ user: u }))),
      get: jest.fn(async () => ({ user: 'x', role: 'member' })),
    };
    const hangoutsRepo = {
      byId: jest.fn(async () => hangout),
      createRow: jest.fn(async () => hangout),
      setRsvps: jest.fn(async () => undefined),
      listByCircle: jest.fn(async () => []),
    };
    const plans = {
      applyOverride: jest.fn(async () => undefined),
      removeOverride: jest.fn(async () => undefined),
    };
    const svc = new CirclesService(
      circles as never,
      members as never,
      { setStatus: jest.fn(), createRow: jest.fn() } as never, // invites
      hangoutsRepo as never,
      {} as never, // windows
      { between: jest.fn(async () => null), save: jest.fn() } as never,
      users as never,
      {} as never, // avatars
      {} as never, // messages
      blocks as never,
      {} as never, // conversationReads
      {} as never, // availabilityService
      {} as never, // visibility
      {} as never, // availabilityNotifier
      plans as never,
      {} as never, // config
      {} as never, // storage
      {
        resolve: jest.fn(
          async (ids: string[]) =>
            new Map(ids.map((id) => [id, { id, name: 'Sam' }])),
        ),
      } as never, // userResolver
      { listByAudienceId: jest.fn(async () => []) } as never, // trackerComparisons
      { removeAllForComparison: jest.fn() } as never, // comparisonMembers
      { listByAudienceId: jest.fn(async () => []) } as never, // mediaComparisons
      { removeAllForComparison: jest.fn() } as never, // mediaComparisonMembers
      undefined, // mail
      undefined, // realtime
      notifications as never,
    );
    return { svc, calls, blocks, hangoutsRepo };
  }

  /** Wait out the fire-and-forget `void this.push...` on the send paths. */
  const settle = () => new Promise((r) => setImmediate(r));

  describe('createHangout', () => {
    it('tells the circle, minus the organizer and anyone blocked', async () => {
      const { svc, calls } = build();
      await svc.createHangout(ORGANIZER, 'c1', {
        title: 'Board games',
        startLocal: '19:00',
        durationMin: 120,
        recurrence: { kind: 'once', date: '2026-08-01' },
      } as never);
      await settle();
      expect(calls).toHaveLength(1);
      // The organizer never hears their own plan, and a block cuts both ways.
      expect(calls[0].ids.sort()).toEqual(['u-a', 'u-b']);
      expect(calls[0].category).toBe('planTogether');
      expect(calls[0].payload.data.kind).toBe('planTogether');
      expect(calls[0].payload.data.entityId).toBe('h1');
      expect(calls[0].payload.data.collapseKey).toBe('hangout-h1');
    });
  });

  describe('rsvp', () => {
    it('tells the ORGANIZER only, never the whole circle', async () => {
      // This is the explicitly rejected design: an RSVP fanned out to everyone
      // turns one plan into N notifications per member. Guard it.
      const { svc, calls } = build();
      await svc.rsvp('u-a', 'h1', 'going');
      await settle();
      expect(calls).toHaveLength(1);
      expect(calls[0].ids).toEqual([ORGANIZER]);
    });

    it('collapses per hangout so a burst of RSVPs stacks into one', async () => {
      const { svc, calls } = build();
      await svc.rsvp('u-a', 'h1', 'going');
      await svc.rsvp('u-b', 'h1', 'declined');
      await settle();
      expect(
        calls.every((c) => c.payload.data.collapseKey === 'hangout-h1'),
      ).toBe(true);
    });

    it('does not notify the organizer about their own RSVP', async () => {
      const { svc, calls } = build();
      await svc.rsvp(ORGANIZER, 'h1', 'declined');
      await settle();
      expect(calls).toHaveLength(0);
    });

    it('stays silent when the responder is blocked with the organizer', async () => {
      const { svc, calls } = build();
      await svc.rsvp('u-blocked', 'h1', 'going');
      await settle();
      expect(calls).toHaveLength(0);
    });
  });
});
