import { SocialService } from './social.service';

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
 * Meetup notices. Both sides were realtime-only before, which meant a proposal
 * reached you only if you happened to have the app open.
 */
describe('SocialService meetup notices', () => {
  const PROPOSER = 'u-prop';
  const INVITEE = 'u-inv';

  const meetup = {
    id: 'm1',
    proposer: PROPOSER,
    invitee: INVITEE,
    date: '2026-08-01',
    startLocal: '16:00',
    durationMin: 120,
    title: 'Coffee',
    status: 'pending',
    createdAt: '2026-07-01T00:00:00Z',
  };

  function build() {
    const calls: PushCall[] = [];
    const notifications = {
      notifyUsers: jest.fn(async (ids, payload, category) => {
        calls.push({ ids, payload, category });
      }),
    };
    const meetupsRepo = {
      createRow: jest.fn(async () => meetup),
      byId: jest.fn(async () => meetup),
      setStatus: jest.fn(async () => undefined),
    };
    const svc = new SocialService(
      { between: jest.fn(async () => ({ status: 'accepted' })) } as never,
      meetupsRepo as never,
      {
        publicById: jest.fn(async (id: string) => ({ id, name: 'Priya' })),
      } as never,
      {} as never, // availabilityService
      {} as never, // visibility
      { applyOverride: jest.fn(async () => undefined) } as never,
      {} as never, // availability marks
      {} as never, // circle members
      { availabilityChanged: jest.fn(async () => undefined) } as never,
      undefined, // realtime
      notifications as never,
    );
    return { svc, calls };
  }

  /** Wait out the fire-and-forget `void this.pushMeetup(...)`. */
  const settle = () => new Promise((r) => setImmediate(r));

  it('tells the invitee when a meetup is proposed', async () => {
    const { svc, calls } = build();
    await svc.propose(PROPOSER, {
      friendUserId: INVITEE,
      date: '2026-08-01',
      start: '16:00',
      durationMin: 120,
      title: 'Coffee',
    } as never);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual([INVITEE]);
    expect(calls[0].category).toBe('planTogether');
    expect(calls[0].payload.data.kind).toBe('planTogether');
    // The meetup itself, so a tap opens the invite rather than the tab.
    expect(calls[0].payload.data.entityId).toBe('m1');
    expect(calls[0].payload.data.collapseKey).toBe('meetup-m1');
  });

  it('tells the PROPOSER when the invite is answered', async () => {
    const { svc, calls } = build();
    await svc.respond(INVITEE, 'm1', true);
    await settle();
    expect(calls).toHaveLength(1);
    // The person waiting on an answer is the proposer, never the whole graph.
    expect(calls[0].ids).toEqual([PROPOSER]);
    expect(calls[0].category).toBe('planTogether');
  });

  it('words a decline without blame', async () => {
    const { svc, calls } = build();
    await svc.respond(INVITEE, 'm1', false);
    await settle();
    expect(String(calls[0].payload.title)).toContain('cannot make that one');
    expect(String(calls[0].payload.body)).toContain('Another time');
  });

  it('collapses per meetup so a back-and-forth leaves one notice', async () => {
    const { svc, calls } = build();
    await svc.respond(INVITEE, 'm1', true);
    await settle();
    expect(calls[0].payload.data.collapseKey).toBe('meetup-m1');
  });
});
