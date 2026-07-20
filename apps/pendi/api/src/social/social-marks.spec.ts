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
}) {
  const listByUsers = jest.fn(async () => []);
  const upsert = jest.fn(async () => undefined);
  const remove = jest.fn(async () => undefined);
  const availabilityChanged = jest.fn(async () => undefined);
  const svc = new SocialService(
    { between: jest.fn(async () => over.friendship ?? null) } as never,
    {} as never, // meetups
    {} as never, // users
    {} as never, // availabilityService
    {} as never, // visibility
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
  return { svc, listByUsers, upsert, remove, availabilityChanged };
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
