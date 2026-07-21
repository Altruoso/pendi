import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SocialService } from './social.service';

/**
 * The hand-drawn availability graph's server rules: reading follows the
 * surface (accepted friendship / circle membership), writing is mine alone and
 * always fans out the availability.changed poke so open graphs refetch.
 */
function harness(over: {
  friendship?: { status: string } | null;
  membership?: { user: string } | null;
  members?: { user: string }[];
  /** What windowedFreeIntervals returns (minute intervals), for free tests. */
  freeIntervals?: [number, number][];
  /** Friend visibility grant (canSee) / circle grant (sharesWithCircle). */
  canSee?: boolean;
  sharesWithCircle?: boolean;
}) {
  const listByUsers = jest.fn(async () => []);
  const upsert = jest.fn(async () => undefined);
  const remove = jest.fn(async () => undefined);
  const availabilityChanged = jest.fn(async () => undefined);
  const windowedFreeIntervals = jest.fn(async () => over.freeIntervals ?? null);
  const svc = new SocialService(
    { between: jest.fn(async () => over.friendship ?? null) } as never,
    {} as never, // meetups
    {} as never, // users
    { windowedFreeIntervals } as never, // availabilityService
    {
      canSee: jest.fn(async () => over.canSee ?? false),
      sharesWithCircle: jest.fn(async () => over.sharesWithCircle ?? false),
    } as never, // visibility
    {} as never, // plans
    { listByUsers, upsert, remove } as never,
    {
      get: jest.fn(async () => over.membership ?? null),
      listByCircle: jest.fn(async () => over.members ?? []),
    } as never,
    { availabilityChanged } as never,
    undefined,
    undefined,
  );
  return {
    svc,
    listByUsers,
    upsert,
    remove,
    availabilityChanged,
    windowedFreeIntervals,
  };
}

describe('manual availability marks', () => {
  it('a friend scope requires an ACCEPTED friendship', async () => {
    const { svc } = harness({ friendship: { status: 'pending' } });
    await expect(
      svc.availabilityMarks('me', { friend: 'them' }, '2026-07-20', 3),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a friend scope reads exactly the pair, over the requested window', async () => {
    const { svc, listByUsers } = harness({
      friendship: { status: 'accepted' },
    });
    await svc.availabilityMarks('me', { friend: 'them' }, '2026-07-20', 3);
    expect(listByUsers).toHaveBeenCalledWith(
      ['me', 'them'],
      '2026-07-20',
      '2026-07-22',
    );
  });

  it('a circle scope requires membership, then reads every member', async () => {
    const outsider = harness({ membership: null });
    await expect(
      outsider.svc.availabilityMarks('me', { circle: 'c1' }, '2026-07-20', 3),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const member = harness({
      membership: { user: 'me' },
      members: [{ user: 'me' }, { user: 'a' }, { user: 'b' }],
    });
    await member.svc.availabilityMarks('me', { circle: 'c1' }, '2026-07-20', 3);
    expect(member.listByUsers).toHaveBeenCalledWith(
      ['me', 'a', 'b'],
      '2026-07-20',
      '2026-07-22',
    );
  });

  it('drawing and clearing write MY row and poke the live audience', async () => {
    const { svc, upsert, remove, availabilityChanged } = harness({});
    await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    });
    expect(upsert).toHaveBeenCalledWith('me', '2026-07-21', '18:00', '20:30');
    await svc.deleteAvailabilityMark('me', '2026-07-21');
    expect(remove).toHaveBeenCalledWith('me', '2026-07-21');
    expect(availabilityChanged).toHaveBeenCalledTimes(2);
    expect(availabilityChanged).toHaveBeenCalledWith('me');
  });
});

describe('computed free time (sharing-gated)', () => {
  const usersIn = (rows: { user: string }[]) => [
    ...new Set(rows.map((r) => r.user)),
  ];

  it("a friend who doesn't share is invisible; only the viewer's free shows", async () => {
    const { svc } = harness({
      friendship: { status: 'accepted' },
      canSee: false,
      freeIntervals: [[540, 720]],
    });
    const rows = await svc.availabilityFree(
      'me',
      { friend: 'them' },
      '2026-07-21',
      1,
    );
    expect(usersIn(rows)).toEqual(['me']);
  });

  it('a sharing friend contributes their computed free time', async () => {
    const { svc } = harness({
      friendship: { status: 'accepted' },
      canSee: true,
      freeIntervals: [[540, 720]],
    });
    const rows = await svc.availabilityFree(
      'me',
      { friend: 'them' },
      '2026-07-21',
      1,
    );
    expect(usersIn(rows).sort()).toEqual(['me', 'them']);
    expect(rows[0]).toMatchObject({
      date: '2026-07-21',
      start: '09:00',
      end: '12:00',
    });
  });

  it('a non-member cannot read a circle, sharing or not', async () => {
    const { svc } = harness({ membership: null });
    await expect(
      svc.availabilityFree('me', { circle: 'c1' }, '2026-07-21', 1),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a circle shows the viewer plus only members who share', async () => {
    const { svc } = harness({
      membership: { user: 'me' },
      members: [{ user: 'me' }, { user: 'a' }, { user: 'b' }],
      sharesWithCircle: true, // a and b both share
      freeIntervals: [[600, 780]],
    });
    const rows = await svc.availabilityFree(
      'me',
      { circle: 'c1' },
      '2026-07-21',
      1,
    );
    expect(usersIn(rows).sort()).toEqual(['a', 'b', 'me']);
  });

  it('clamps a past-midnight interval to the calendar day (23:59, never 00:00)', async () => {
    const { svc } = harness({
      friendship: { status: 'accepted' },
      canSee: false,
      freeIntervals: [[1380, 1560]], // 23:00 → 02:00 next day (unfolded)
    });
    const rows = await svc.availabilityFree(
      'me',
      { friend: 'them' },
      '2026-07-21',
      1,
    );
    expect(rows).toEqual([
      { user: 'me', date: '2026-07-21', start: '23:00', end: '23:59' },
    ]);
  });

  it('computes the window in parallel, bounded, and still in day order', async () => {
    // Each cell is a day plan, and a cold one waits on a weather call — done one
    // after another that is people × days round trips before anything paints.
    // They overlap now, but not without limit: a big circle must not become a
    // burst of upstream calls.
    const { svc, windowedFreeIntervals } = harness({
      membership: { user: 'me' },
      members: [{ user: 'me' }, { user: 'a' }, { user: 'b' }],
      sharesWithCircle: true,
      freeIntervals: [[540, 600]],
    });
    let inFlight = 0;
    let peak = 0;
    windowedFreeIntervals.mockImplementation(async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return [[540, 600]] as [number, number][];
    });

    const rows = await svc.availabilityFree(
      'me',
      { circle: 'c1' },
      '2026-07-21',
      4,
    );

    expect(windowedFreeIntervals).toHaveBeenCalledTimes(12); // 3 people × 4 days
    expect(peak).toBeGreaterThan(1); // they really do overlap…
    expect(peak).toBeLessThanOrEqual(6); // …up to the cap, never past it
    // Order is part of the contract: the client reads these positionally per
    // day, so parallelism must not shuffle them.
    expect(rows.map((r) => `${r.date} ${r.user}`)).toEqual([
      '2026-07-21 me',
      '2026-07-21 a',
      '2026-07-21 b',
      '2026-07-22 me',
      '2026-07-22 a',
      '2026-07-22 b',
      '2026-07-23 me',
      '2026-07-23 a',
      '2026-07-23 b',
      '2026-07-24 me',
      '2026-07-24 a',
      '2026-07-24 b',
    ]);
  });
});
