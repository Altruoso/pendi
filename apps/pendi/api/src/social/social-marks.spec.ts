import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { mergeClockWindows } from '@pendi/types';
import { SocialService } from './social.service';

/**
 * The hand-drawn availability graph's server rules: reading follows the
 * surface (accepted friendship / circle membership), writing is mine alone and
 * always fans out the availability.changed poke so open graphs refetch.
 *
 * The marks repository is FAKED here, storage and all, because the service's
 * job is exactly the part a fake can show: which repository operation each
 * gesture reaches for, whose id it is scoped to, and whether the poke fires.
 * The merge itself and the SQL scoping that enforces ownership are the
 * repository's, and are attacked in `@pendi/data`'s own spec against a model of
 * the table.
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
  /** Rows the marks table starts with, across every user and date. */
  marks?: Mark[];
}) {
  const listByUsers = jest.fn(async () => []);
  const availabilityChanged = jest.fn(async () => undefined);
  const windowedFreeIntervals = jest.fn(async () => over.freeIntervals ?? null);
  const table = marksTable(over.marks ?? []);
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
    { listByUsers, ...table.repo } as never,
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
    availabilityChanged,
    windowedFreeIntervals,
    ...table,
  };
}

type Mark = {
  id: string;
  user: string;
  date: string;
  start: string;
  end: string;
};

/**
 * A stand-in for `AvailabilityMarksRepository` that really stores rows, so a
 * test can say what the DAY looks like after a gesture instead of only which
 * method was called with what. It reproduces the three behaviours the service
 * depends on and nothing else: `saveWindow` re-merges the date through the one
 * shared `mergeClockWindows` (a second copy of that rule is the one thing this
 * file must never grow), every write is filtered by the `userId` it is handed,
 * and a delete naming nothing is a no-op.
 *
 * That middle one is an ASSUMPTION this fake makes, not a fact it can prove:
 * ownership scoping is SQL, it lives in the real repository, and a fake that
 * applies it unconditionally would keep agreeing with itself even if the SQL
 * lost the clause. So it is attacked where it actually lives — @pendi/data's
 * spec deletes `user = $uid` from each statement and expects tests to fail. All
 * this file can hold the service to is the argument it passes, which the
 * cross-user test below asserts directly.
 */
function marksTable(initial: Mark[]) {
  const rows: Mark[] = initial.map((r) => ({ ...r }));
  let seq = 0;
  const day = (userId: string, date: string) =>
    rows
      .filter((r) => r.user === userId && r.date === date)
      .sort((a, b) => (a.start < b.start ? -1 : 1));

  const saveWindow = jest.fn(
    async (
      userId: string,
      input: { id?: string; date: string; start: string; end: string },
    ) => {
      const id = input.id ? input.id : null;
      const before = day(userId, input.date);
      const others = id != null ? before.filter((r) => r.id !== id) : before;
      const merged = mergeClockWindows([...others, input]);
      // Everything of this user's on the date goes, plus the row the id names
      // if it lived on another date (a move) — both scoped by `user`, which is
      // what makes someone else's token inert here.
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (r.user !== userId) continue;
        if (r.date === input.date || r.id === id) rows.splice(i, 1);
      }
      for (const w of merged) {
        rows.push({ id: `w${seq++}`, user: userId, date: input.date, ...w });
      }
      return day(userId, input.date);
    },
  );

  const removeById = jest.fn(async (userId: string, id: string) => {
    const at = rows.findIndex((r) => r.user === userId && r.id === id);
    if (at >= 0) rows.splice(at, 1);
  });

  const removeForDate = jest.fn(async (userId: string, date: string) => {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].user === userId && rows[i].date === date) rows.splice(i, 1);
    }
  });

  return {
    rows,
    saveWindow,
    removeById,
    removeForDate,
    repo: { saveWindow, removeById, removeForDate },
  };
}

/** The stored day as `[start, end]` pairs — what the user sees as bars. */
const spans = (marks: { start: string; end: string }[]) =>
  marks.map((m) => [m.start, m.end]);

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

  it('a second draw on a date ADDS a window instead of replacing the first', async () => {
    // The whole point of the change: a day is "free 09:00–12:00 and again
    // 18:00–20:30", not whichever window was drawn last.
    const { svc } = harness({});
    await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '09:00',
      end: '12:00',
    });
    const day = await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    });
    expect(spans(day)).toEqual([
      ['09:00', '12:00'],
      ['18:00', '20:30'],
    ]);
  });

  it('returns the merged day, so the client renders the truth and not its guess', async () => {
    const { svc } = harness({
      marks: [
        {
          id: 'w-a',
          user: 'me',
          date: '2026-07-21',
          start: '09:00',
          end: '12:00',
        },
      ],
    });
    const overlapping = await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '11:00',
      end: '14:00',
    });
    expect(spans(overlapping)).toEqual([['09:00', '14:00']]);

    // Touching counts as one stretch too — a seam at 14:00 is a line the user
    // never drew.
    const touching = await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '14:00',
      end: '16:00',
    });
    expect(spans(touching)).toEqual([['09:00', '16:00']]);
  });

  it('every returned window is addressable, so the × can be offered at once', async () => {
    const { svc } = harness({});
    const day = await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    });
    // Absent — never `''` — is the only way to say "not a persisted mark", so
    // a row from a save must carry a real id or the bar is undeletable.
    expect(day.every((m) => typeof m.id === 'string' && m.id.length > 0)).toBe(
      true,
    );
  });

  it('re-draws the window an id names rather than stacking onto its old place', async () => {
    // A drag moves a bar. Sent without its id it would be a NEW window that
    // merges with where the bar used to be, and a 12:00–18:00 bar dragged two
    // hours later would come back 12:00–20:00 — the drag "sticking" to its
    // origin. The id is what makes it a move.
    const { svc } = harness({
      marks: [
        {
          id: 'w-a',
          user: 'me',
          date: '2026-07-21',
          start: '12:00',
          end: '18:00',
        },
      ],
    });
    const day = await svc.saveAvailabilityMark('me', {
      id: 'w-a',
      date: '2026-07-21',
      start: '14:00',
      end: '20:00',
    });
    expect(spans(day)).toEqual([['14:00', '20:00']]);
  });

  it('treats an id that names nothing as a fresh draw, never a 404', async () => {
    // A stale id (a second tab, a live update mid-drag) must not throw away
    // the drag the user just made.
    const { svc } = harness({});
    const day = await svc.saveAvailabilityMark('me', {
      id: 'w-vanished',
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    });
    expect(spans(day)).toEqual([['18:00', '20:30']]);
  });

  it('deletes ONE window by id and leaves the rest of the day standing', async () => {
    const { svc, rows } = harness({
      marks: [
        {
          id: 'w-a',
          user: 'me',
          date: '2026-07-21',
          start: '09:00',
          end: '12:00',
        },
        {
          id: 'w-b',
          user: 'me',
          date: '2026-07-21',
          start: '18:00',
          end: '20:30',
        },
      ],
    });
    await svc.deleteAvailabilityMarkById('me', 'w-a');
    expect(spans(rows)).toEqual([['18:00', '20:30']]);
  });

  it('a delete naming nothing of mine is a no-op, not an error', async () => {
    const { svc, rows, availabilityChanged } = harness({
      marks: [
        {
          id: 'w-a',
          user: 'me',
          date: '2026-07-21',
          start: '09:00',
          end: '12:00',
        },
      ],
    });
    await expect(
      svc.deleteAvailabilityMarkById('me', 'w-gone'),
    ).resolves.toBeUndefined();
    expect(spans(rows)).toEqual([['09:00', '12:00']]);
    // Still pokes: the caller believes something changed, and a graph that
    // refetches once too often is cheaper than one left stale.
    expect(availabilityChanged).toHaveBeenCalledWith('me');
  });

  it('clearing a date removes EVERY window on it, and only that date', async () => {
    const { svc, rows } = harness({
      marks: [
        {
          id: 'w-a',
          user: 'me',
          date: '2026-07-21',
          start: '09:00',
          end: '12:00',
        },
        {
          id: 'w-b',
          user: 'me',
          date: '2026-07-21',
          start: '18:00',
          end: '20:30',
        },
        {
          id: 'w-c',
          user: 'me',
          date: '2026-07-22',
          start: '10:00',
          end: '11:00',
        },
      ],
    });
    await svc.clearAvailabilityMarks('me', '2026-07-21');
    expect(rows).toEqual([
      {
        id: 'w-c',
        user: 'me',
        date: '2026-07-22',
        start: '10:00',
        end: '11:00',
      },
    ]);
  });

  it('writes as the AUTHENTICATED user, never as one named in the body', async () => {
    // The id is opaque now, so ownership is no longer carried by the key: the
    // caller's own id is the only thing scoping a write. A body that tries to
    // name someone else must not reach the repository as them.
    const { svc, saveWindow, removeById, removeForDate } = harness({});
    await svc.saveAvailabilityMark('me', {
      user: 'them',
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    } as never);
    expect(saveWindow.mock.calls[0][0]).toBe('me');
    await svc.deleteAvailabilityMarkById('me', 'w-a');
    expect(removeById).toHaveBeenCalledWith('me', 'w-a');
    await svc.clearAvailabilityMarks('me', '2026-07-21');
    expect(removeForDate).toHaveBeenCalledWith('me', '2026-07-21');
  });

  it("cannot touch another user's window through its id", async () => {
    const theirs: Mark[] = [
      {
        id: 'w-theirs',
        user: 'them',
        date: '2026-07-21',
        start: '09:00',
        end: '12:00',
      },
    ];
    const { svc, rows, saveWindow, removeById, removeForDate } = harness({
      marks: theirs,
    });
    // Every write path, addressed with a token lifted from their lane on the
    // shared graph.
    await svc.deleteAvailabilityMarkById('me', 'w-theirs');
    await svc.clearAvailabilityMarks('me', '2026-07-21');
    const day = await svc.saveAvailabilityMark('me', {
      id: 'w-theirs',
      date: '2026-07-21',
      start: '20:00',
      end: '21:00',
    });
    // What the SERVICE is answerable for, and the only half of this a fake of
    // the repository can show: every write reached the repository as the
    // AUTHENTICATED caller, never as an owner inferred from the token it was
    // handed. Enforcing that scoping from there is the repository's `user =
    // $uid`, and it is attacked — clause deleted, tests expected to fail —
    // against a model of the table in @pendi/data's own spec, because a fake
    // that filters by user of its own accord can only ever agree with itself.
    for (const call of [
      ...saveWindow.mock.calls,
      ...removeById.mock.calls,
      ...removeForDate.mock.calls,
    ]) {
      expect(call[0]).toBe('me');
    }
    // Their window is untouched, and the save landed on MY day — a foreign id
    // is a create, the same as any other id that names nothing of mine.
    expect(rows.filter((r) => r.user === 'them')).toEqual(theirs);
    expect(spans(day)).toEqual([['20:00', '21:00']]);
  });

  it('every write pokes the live audience so open graphs refetch', async () => {
    const { svc, availabilityChanged } = harness({});
    await svc.saveAvailabilityMark('me', {
      date: '2026-07-21',
      start: '18:00',
      end: '20:30',
    });
    await svc.deleteAvailabilityMarkById('me', 'w-a');
    await svc.clearAvailabilityMarks('me', '2026-07-21');
    expect(availabilityChanged).toHaveBeenCalledTimes(3);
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
