import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ComparisonMemberRow, TrackerComparisonRow } from '@pendi/data';
import { ComparisonFanoutService } from './comparison-fanout.service';
import { TrackerComparisonsService } from './tracker-comparisons.service';

/**
 * Tracker comparisons. Repositories are in-memory fakes rather than stubs that
 * answer one question, because almost everything worth testing here is about
 * the SECOND read: a membership row says somebody accepted, and the friendship
 * row says whether that acceptance still means anything today.
 *
 * The fan-out service is the REAL one, so the live-consent rule under test is
 * the shipped one and not a re-implementation of it in the harness.
 */

const OWNER = 'u-owner';
const FRIEND = 'u-friend';
const THIRD = 'u-third';
const STRANGER = 'u-stranger';
/** Somebody invited to WATCH: they accept, contribute no series of their own,
 *  and may still end up looking after the comparison. */
const WATCHER = 'u-watcher';

const pairKey = (a: string, b: string) => [a, b].sort().join('~');
const memberKey = (comparisonId: string, userId: string) =>
  `${comparisonId}~${userId}`;

interface Seed {
  /** `[a, b, status]` friendship edges. */
  friends?: Array<[string, string, 'accepted' | 'pending']>;
  /** circleId → member user ids. */
  circles?: Record<string, string[]>;
  /** userId → trackerId → that tracker's stored counts. */
  trackers?: Record<string, Record<string, Record<string, number>>>;
  /**
   * `${userId}~${trackerId}` → that tracker's own unit and daily goal.
   *
   * Kept apart from `trackers` above rather than folded into it, because these
   * two are the only things a member's completion criterion is resolved from
   * and almost every test in this file wants neither. A comparison whose
   * participants have no goals of their own is drawn in raw VALUES, which is
   * what every assertion written before criteria existed assumes — so the
   * default seed has to stay goal-less, and a test that wants the other axis
   * says so here.
   */
  trackerMeta?: Record<string, { unit?: string; target?: number }>;
  /** userId → trackerId, for trackers whose series is computed on read. */
  derived?: Record<string, string[]>;
  /** `${userId}~${trackerId}` → what the derive path returns. */
  derivedSeries?: Record<string, Record<string, number>>;
  /** `[a, b]` block pairs. Direction is irrelevant — a block is mutual-effect. */
  blocks?: Array<[string, string]>;
}

function build(seed: Seed = {}) {
  const comparisons = new Map<string, TrackerComparisonRow>();
  const members = new Map<string, ComparisonMemberRow>();
  const friends = new Map<string, string>();
  for (const [a, b, status] of seed.friends ?? []) {
    friends.set(pairKey(a, b), status);
  }
  const circles = new Map<string, string[]>(Object.entries(seed.circles ?? {}));
  const trackers = new Map<
    string,
    {
      id: string;
      source: string;
      unit?: string;
      target?: number;
      data: { counts: Record<string, number> };
    }
  >();
  const metaOf = (uid: string, tid: string) =>
    seed.trackerMeta?.[`${uid}~${tid}`] ?? {};
  for (const [uid, owned] of Object.entries(seed.trackers ?? {})) {
    for (const [tid, counts] of Object.entries(owned)) {
      trackers.set(`${uid}~${tid}`, {
        id: tid,
        source: 'manual',
        ...metaOf(uid, tid),
        data: { counts },
      });
    }
  }
  for (const [uid, ids] of Object.entries(seed.derived ?? {})) {
    for (const tid of ids) {
      trackers.set(`${uid}~${tid}`, {
        id: tid,
        source: 'derived',
        ...metaOf(uid, tid),
        data: { counts: {} },
      });
    }
  }

  let nextId = 1;
  const comparisonsRepo = {
    createRow: jest.fn(async (row: Omit<TrackerComparisonRow, 'id'>) => {
      const created = { ...row, id: `cmp${nextId++}` };
      comparisons.set(created.id, created);
      return created;
    }),
    byId: jest.fn(async (id: string) => comparisons.get(id) ?? null),
    byIds: jest.fn(async (ids: string[]) =>
      ids.flatMap((id) => {
        const row = comparisons.get(id);
        return row ? [row] : [];
      }),
    ),
    patch: jest.fn(async (id: string, data: Record<string, unknown>) => {
      const current = comparisons.get(id);
      if (!current) return null;
      // MERGE stores an explicit null and `plain()` strips nulls on read, so a
      // nulled field comes back ABSENT. Reproduced here, because "null clears
      // the shared goal" is otherwise untestable.
      const next = { ...current, ...data } as Record<string, unknown>;
      for (const [k, v] of Object.entries(next)) {
        if (v === null) delete next[k];
      }
      const row = next as unknown as TrackerComparisonRow;
      comparisons.set(id, row);
      return row;
    }),
    remove: jest.fn(async (id: string) => {
      comparisons.delete(id);
    }),
    listByAudienceId: jest.fn(async (audienceId: string) =>
      [...comparisons.values()].filter((c) => c.audienceId === audienceId),
    ),
    removeByAudienceId: jest.fn(async (audienceId: string) => {
      for (const [id, c] of comparisons) {
        if (c.audienceId === audienceId) comparisons.delete(id);
      }
    }),
  };

  const membersRepo = {
    add: jest.fn(async (row: ComparisonMemberRow) => {
      members.set(memberKey(row.comparison, row.user), { ...row });
    }),
    get: jest.fn(
      async (cid: string, uid: string) =>
        members.get(memberKey(cid, uid)) ?? null,
    ),
    listByComparison: jest.fn(async (cid: string) =>
      [...members.values()].filter((m) => m.comparison === cid),
    ),
    listByUser: jest.fn(async (uid: string) =>
      [...members.values()].filter((m) => m.user === uid),
    ),
    listByTracker: jest.fn(async (uid: string, tid: string) =>
      [...members.values()].filter((m) => m.user === uid && m.tracker === tid),
    ),
    // Both binding writes set `kind` in the SAME statement the real repository
    // does. Mirroring that here is not decoration: without it a watcher who
    // binds stays `kind: 'watcher'` in the fake while carrying a tracker, and
    // every kind-dependent assertion below would be testing the harness's
    // invention rather than the shipped upgrade.
    bind: jest.fn(async (cid: string, uid: string, tid: string) => {
      const row = members.get(memberKey(cid, uid));
      if (row) {
        members.set(memberKey(cid, uid), {
          ...row,
          tracker: tid,
          kind: 'participant',
        });
      }
    }),
    acceptWithTracker: jest.fn(
      async (cid: string, uid: string, tid: string, at: string) => {
        const row = members.get(memberKey(cid, uid));
        if (row) {
          members.set(memberKey(cid, uid), {
            ...row,
            tracker: tid,
            kind: 'participant',
            status: 'accepted',
            joinedAt: at,
          });
        }
      },
    ),
    /** Accepting with nothing bound — a WATCHER joining. `kind` is deliberately
     *  untouched, exactly as the real statement leaves it: it was settled by the
     *  invitation, and this call is the person agreeing to that arrangement. */
    acceptWithoutTracker: jest.fn(
      async (cid: string, uid: string, at: string) => {
        const row = members.get(memberKey(cid, uid));
        if (row) {
          members.set(memberKey(cid, uid), {
            ...row,
            status: 'accepted',
            joinedAt: at,
          });
        }
      },
    ),
    setStatus: jest.fn(),
    remove: jest.fn(async (cid: string, uid: string) => {
      members.delete(memberKey(cid, uid));
    }),
    removeAllForComparison: jest.fn(async (cid: string) => {
      for (const [k, m] of members) if (m.comparison === cid) members.delete(k);
    }),
  };

  const friendshipsRepo = {
    between: jest.fn(async (a: string, b: string) => {
      const status = friends.get(pairKey(a, b));
      return status ? { requester: a, addressee: b, status } : null;
    }),
  };
  const circleMembersRepo = {
    get: jest.fn(async (cid: string, uid: string) =>
      circles.get(cid)?.includes(uid) ? { circle: cid, user: uid } : null,
    ),
    listByCircle: jest.fn(async (cid: string) =>
      (circles.get(cid) ?? []).map((user) => ({ circle: cid, user })),
    ),
  };
  // Reads that FAIL, as opposed to rows that are not there. The repository
  // answers a missing row with `null` and never throws for it, so a throw here
  // is the infrastructure case and nothing else.
  const unreadable = new Set<string>();
  const trackersRepo = {
    get: jest.fn(async (uid: string, tid: string) => {
      if (unreadable.has(`${uid}~${tid}`)) {
        throw new Error('surreal is having a moment');
      }
      return trackers.get(`${uid}~${tid}`) ?? null;
    }),
  };
  const trackerService = {
    series: jest.fn(
      async (uid: string, tid: string) =>
        seed.derivedSeries?.[`${uid}~${tid}`] ?? {},
    ),
  };
  const userResolver = {
    resolve: jest.fn(
      async (ids: string[]) =>
        new Map(
          [...new Set(ids)].map((id) => [
            id,
            { id, name: id, email: `${id}@example.test` },
          ]),
        ),
    ),
  };
  const users = {
    publicById: jest.fn(async (id: string) => ({ id, name: id, email: '' })),
  };
  // Blocks are mutual-effect and the repository answers symmetrically, so the
  // fake stores unordered pairs and reports every counterpart of whoever asks.
  const blockPairs = new Set<string>(
    (seed.blocks ?? []).map(([a, b]) => pairKey(a, b)),
  );
  const blocks = {
    blockedEitherWayIds: jest.fn(async (userId: string) =>
      [...blockPairs].flatMap((pair) => {
        const [a, b] = pair.split('~');
        if (a === userId) return [b];
        if (b === userId) return [a];
        return [];
      }),
    ),
  };
  const pushes: Array<{
    ids: string[];
    payload: { title: string; body: string; data: Record<string, unknown> };
    category: string;
  }> = [];
  const notifications = {
    notifyUsers: jest.fn(async (ids, payload, category) => {
      pushes.push({ ids, payload, category });
      return { delivered: ids.length, suppressed: 0, failed: 0 };
    }),
  };
  const emitted: Array<{ ids: string[]; event: { comparisonId: string } }> = [];
  const realtime = {
    emitToUsers: jest.fn((ids: Iterable<string>, event) => {
      emitted.push({ ids: [...ids], event });
    }),
  };

  const fanout = new ComparisonFanoutService(
    comparisonsRepo as never,
    membersRepo as never,
    friendshipsRepo as never,
    circleMembersRepo as never,
    blocks as never,
    realtime as never,
  );
  const svc = new TrackerComparisonsService(
    comparisonsRepo as never,
    membersRepo as never,
    friendshipsRepo as never,
    circleMembersRepo as never,
    trackersRepo as never,
    trackerService as never,
    userResolver as never,
    users as never,
    blocks as never,
    fanout,
    notifications as never,
  );

  return {
    svc,
    fanout,
    comparisons,
    members,
    friends,
    circles,
    trackers,
    trackerService,
    pushes,
    emitted,
    blockPairs,
    realtime,
    /** Block after the fact, the way a real one lands: mid-comparison. */
    block: (a: string, b: string) => blockPairs.add(pairKey(a, b)),
    /**
     * Edit somebody's own tracker meta, the way the ordinary tracker form does
     * — a surface with no comparison anywhere in it. This is the write that
     * moves a denominator for everybody watching.
     */
    retarget: (
      uid: string,
      tid: string,
      meta: { unit?: string; target?: number },
    ) => {
      const t = trackers.get(`${uid}~${tid}`);
      if (t) trackers.set(`${uid}~${tid}`, { ...t, ...meta });
    },
    /** Make one tracker's read THROW, the way a database having a moment does.
     *  Not the same event as deleting it, and the chart must not confuse the
     *  two. */
    breakRead: (uid: string, tid: string) => unreadable.add(`${uid}~${tid}`),
    /** …and the moment it passes. */
    healRead: (uid: string, tid: string) => unreadable.delete(`${uid}~${tid}`),
    /** Log a day onto somebody's tracker — the one event that must never move
     *  which axis the chart is drawn on. */
    log: (uid: string, tid: string, day: string, value: number) => {
      const t = trackers.get(`${uid}~${tid}`);
      if (t) t.data.counts[day] = value;
    },
    /** Break a friendship without deleting a thing else — the whole point. */
    unfriend: (a: string, b: string) => friends.delete(pairKey(a, b)),
    refriend: (a: string, b: string) => friends.set(pairKey(a, b), 'accepted'),
  };
}

/** Wait out the fire-and-forget `void this.push…` on the send paths. */
const settle = () => new Promise((r) => setImmediate(r));

/** A `joinedAt` planted on a stored row before an act that must not re-stamp
 *  it. Far enough back that a restamp is unmistakable, so the assertion pins
 *  the write rather than racing the millisecond the test runs in. */
const JOINED_LONG_AGO = '2020-01-01T00:00:00.000Z';

/** Series rows by member, for the assertions that are about WHOSE numbers came
 *  back rather than about the order they arrived in. The shipped order is
 *  joinedAt then user id, and `joinedAt` is a real clock — two rows written
 *  inside one millisecond tie and fall back to the id, so position is not
 *  something a test may hold still. */
const byUser = <T extends { userId: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => a.userId.localeCompare(b.userId));

/** The refusal a call produced, as a comparable string — for the cases where
 *  what matters is that two different situations answer IDENTICALLY. */
async function refusal(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return 'it went through';
  } catch (e) {
    return (e as Error).message;
  }
}

const friendReq = (over: Record<string, unknown> = {}) => ({
  scope: 'friend' as const,
  audienceId: FRIEND,
  name: 'Water',
  trackerId: 't-owner',
  ...over,
});

describe('TrackerComparisonsService', () => {
  // ── Gate 1: you bind only your own tracker ────────────────────────────────
  //
  // Every one of these three is the same leak from a different door: a member
  // row naming somebody else's tracker id turns their private series into a
  // thing other people read.

  it('refuses to start a comparison on a tracker that is not yours', async () => {
    const { svc } = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [FRIEND]: { 't-theirs': {} } },
    });
    await expect(
      svc.create(OWNER, friendReq({ trackerId: 't-theirs' }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to accept with a tracker that is not yours', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    // The owner's tracker id is visible to the owner and guessable to anyone;
    // binding it must not be possible from another account.
    await expect(
      w.svc.accept(FRIEND, cmp.id, { trackerId: 't-owner' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.status).toBe('pending');
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.tracker).toBeUndefined();
  });

  it('refuses to rebind onto a tracker that is not yours', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await expect(
      w.svc.bind(FRIEND, cmp.id, { trackerId: 't-owner' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.tracker).toBe('t-friend');
  });

  // ── Gate 2: scope decides what audienceId means ───────────────────────────

  it('refuses a friend comparison with somebody who has not accepted a friendship', async () => {
    const pending = build({
      friends: [[OWNER, FRIEND, 'pending']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    await expect(
      pending.svc.create(OWNER, friendReq() as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const none = build({ trackers: { [OWNER]: { 't-owner': {} } } });
    // A stranger id and a non-friend id must produce the SAME answer, so the
    // error never reports whether an account exists.
    const a = await refusal(none.svc.create(OWNER, friendReq() as never));
    const b = await refusal(
      none.svc.create(OWNER, friendReq({ audienceId: STRANGER }) as never),
    );
    expect(a).not.toBe('it went through');
    expect(a).toBe(b);
  });

  it('refuses yourself as the other side of a comparison', async () => {
    const { svc } = build({ trackers: { [OWNER]: { 't-owner': {} } } });
    await expect(
      svc.create(OWNER, friendReq({ audienceId: OWNER }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a circle comparison in a circle you are not in', async () => {
    const { svc } = build({
      circles: { 'c-1': [FRIEND, THIRD] },
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    await expect(
      svc.create(
        OWNER,
        friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('invites every other member of the circle, and stores the circle as the audience', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    expect(cmp.audienceId).toBe('c-1');
    expect(cmp.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND, THIRD].sort(),
    );
    expect(
      cmp.members
        .filter((m) => m.status === 'pending')
        .map((m) => m.user.id)
        .sort(),
    ).toEqual([FRIEND, THIRD].sort());
  });

  it('leaves a friend comparison with no audienceId — its audience is its member rows', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(cmp.audienceId).toBeUndefined();
    expect(w.comparisons.get(cmp.id)?.audienceId).toBeUndefined();
  });

  // ── Gate 2b: reading needs membership, the series needs acceptance ────────

  it('does not let a non-member read a comparison', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(w.svc.get(STRANGER, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      w.svc.series(STRANGER, cmp.id, '2026-08-01', '2026-08-07', 0),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('withholds the chart until the invitation is accepted', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    // A pending invitee may see WHAT they were invited to…
    await expect(w.svc.get(FRIEND, cmp.id)).resolves.toBeDefined();
    // …and nothing anybody logged.
    await expect(
      w.svc.series(FRIEND, cmp.id, '2026-08-01', '2026-08-07', 0),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await expect(
      w.svc.series(FRIEND, cmp.id, '2026-08-01', '2026-08-07', 0),
    ).resolves.toBeDefined();
  });

  // ── Gate 3: the relationship is the consent, re-checked every read ────────

  it('goes dormant when the friendship ends, and comes back intact when it resumes', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 4 } },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    w.unfriend(OWNER, FRIEND);

    // The ex-friend loses the comparison entirely…
    await expect(w.svc.get(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await w.svc.list(FRIEND)).toEqual([]);
    // …and the owner keeps the comparison but loses THEIR numbers at once.
    const owned = await w.svc.get(OWNER, cmp.id);
    expect(owned.members.map((m) => m.user.id)).toEqual([OWNER]);
    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series.map((s) => s.userId)).toEqual([OWNER]);

    // Nothing was deleted, so re-friending restores the comparison AND the
    // tracker each of them had already bound.
    w.refriend(OWNER, FRIEND);
    const back = await w.svc.get(FRIEND, cmp.id);
    expect(back.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(back.members.find((m) => m.user.id === FRIEND)?.trackerId).toBe(
      't-friend',
    );
  });

  it('re-checks live circle membership the same way', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND] },
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    w.circles.set('c-1', [OWNER]);

    await expect(w.svc.get(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const owned = await w.svc.get(OWNER, cmp.id);
    expect(owned.members.map((m) => m.user.id)).toEqual([OWNER]);
  });

  // ── Gate 3b: a block stops the numbers, not just the pushes ───────────────
  //
  // `ModerationService.block` severs the friendship but deliberately leaves any
  // shared CIRCLE intact, so circle liveness alone keeps a blocked pair reading
  // each other's days. Meanwhile the blocker has watched the other person
  // vanish from their stories, DMs and lists, and has every reason to believe
  // the cut-off worked.

  it('stops a blocked pair seeing each other in a circle they both remain in', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 9 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 4 } },
        [THIRD]: { 't-third': { '2026-08-01': 6 } },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);

    w.block(OWNER, FRIEND);

    const window = ['2026-08-01', '2026-08-07'] as const;
    const ownerChart = await w.svc.series(OWNER, cmp.id, ...window, 0);
    const friendChart = await w.svc.series(FRIEND, cmp.id, ...window, 0);
    const thirdChart = await w.svc.series(THIRD, cmp.id, ...window, 0);

    // Neither of them can read the other's per-day counts any more…
    expect(ownerChart.series.map((s) => s.userId).sort()).toEqual(
      [OWNER, THIRD].sort(),
    );
    expect(friendChart.series.map((s) => s.userId).sort()).toEqual(
      [FRIEND, THIRD].sort(),
    );
    // …nor their name and membership…
    expect(
      (await w.svc.get(OWNER, cmp.id)).members.map((m) => m.user.id).sort(),
    ).toEqual([OWNER, THIRD].sort());
    // …but the block is between the two of THEM. It does not evict either from
    // a circle they both still belong to, and the bystander sees everyone.
    expect(thirdChart.series.map((s) => s.userId).sort()).toEqual(
      [OWNER, FRIEND, THIRD].sort(),
    );
    // And neither of them loses the comparison itself.
    expect((await w.svc.list(FRIEND)).map((c) => c.id)).toEqual([cmp.id]);
  });

  it('stops a blocked pair who are both merely friends OF the owner', async () => {
    // The gap liveness cannot see: neither blocked party is the owner, so both
    // of their edges to the owner survive and both stay live.
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
        [FRIEND, THIRD, 'accepted'],
      ],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 1 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 2 } },
        [THIRD]: { 't-third': { '2026-08-01': 3 } },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);

    w.block(FRIEND, THIRD);

    const window = ['2026-08-01', '2026-08-07'] as const;
    expect(
      (await w.svc.series(FRIEND, cmp.id, ...window, 0)).series
        .map((s) => s.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND].sort());
    expect(
      (await w.svc.series(THIRD, cmp.id, ...window, 0)).series
        .map((s) => s.userId)
        .sort(),
    ).toEqual([OWNER, THIRD].sort());
    // The owner, who blocked nobody, still sees the whole comparison.
    expect(
      (await w.svc.series(OWNER, cmp.id, ...window, 0)).series
        .map((s) => s.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND, THIRD].sort());
  });

  it('keeps a blocked pair out of the live nudges the other one causes', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: {
        [OWNER]: { 't-owner': {} },
        [FRIEND]: { 't-friend': {} },
        [THIRD]: { 't-third': {} },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);
    w.block(OWNER, FRIEND);
    w.emitted.length = 0;

    await w.svc.update(OWNER, cmp.id, { name: 'Glasses' } as never);
    // The event says a particular comparison changed at a particular moment,
    // and the owner is what changed it. That is a thing they are doing.
    expect(w.emitted.flatMap((e) => e.ids)).toEqual([THIRD]);
  });

  // ── The per-viewer projection ─────────────────────────────────────────────

  it('fills in trackerId on the viewer’s own row only, and hasBound on everybody’s', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const seen = await w.svc.accept(FRIEND, cmp.id, {
      trackerId: 't-friend',
    } as never);

    const mine = seen.members.find((m) => m.user.id === FRIEND);
    const theirs = seen.members.find((m) => m.user.id === OWNER);
    expect(mine?.trackerId).toBe('t-friend');
    expect(mine?.hasBound).toBe(true);
    // The other person's tracker id addresses a record in their private list.
    expect(theirs?.trackerId).toBeUndefined();
    expect(theirs?.hasBound).toBe(true);
  });

  it('reports a member who has not picked a tracker as unbound rather than silent', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const pending = cmp.members.find((m) => m.user.id === FRIEND);
    expect(pending?.hasBound).toBe(false);
    expect(pending?.trackerId).toBeUndefined();
  });

  // ── Who may change what ───────────────────────────────────────────────────

  it('keeps renaming, retargeting, deleting and inviting with the owner', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    await expect(
      w.svc.update(FRIEND, cmp.id, { name: 'Theirs now' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.remove(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      w.svc.invite(FRIEND, cmp.id, { userIds: [THIRD] } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ── Stewardship: a shared thing always has somebody who can decide ────────

  it('hands a circle comparison to the earliest-joined member left when its owner leaves the circle', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: {
        [OWNER]: { 't-owner': {} },
        [FRIEND]: { 't-friend': {} },
        [THIRD]: { 't-third': {} },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    // Pin the join order rather than racing the clock: THIRD accepted first.
    const stamp = (user: string, joinedAt: string) => {
      const row = w.members.get(memberKey(cmp.id, user));
      if (!row) throw new Error(`no member row for ${user}`);
      w.members.set(memberKey(cmp.id, user), { ...row, joinedAt });
    };
    stamp(THIRD, '2026-08-02T00:00:00Z');
    stamp(FRIEND, '2026-08-03T00:00:00Z');

    w.circles.set('c-1', [FRIEND, THIRD]);

    // Left as it was, this comparison would sit in the circle with every one of
    // its controls belonging to somebody no remaining member can even see.
    const asHeir = await w.svc.get(THIRD, cmp.id);
    const asOther = await w.svc.get(FRIEND, cmp.id);

    // `owner` stays the CREATOR — a historical fact, the same for both readers,
    // and carrying no signal about who is currently present.
    expect(asHeir.owner).toBe(OWNER);
    expect(asOther.owner).toBe(OWNER);

    // Stewardship rides `role`, and ONLY on the reader's own row. The heir is
    // told they may act; nobody is told who else may.
    expect(asHeir.members.find((m) => m.role === 'owner')?.user.id).toBe(THIRD);
    expect(asOther.members.find((m) => m.role === 'owner')).toBeUndefined();
    expect(asOther.members.map((m) => m.user.id).sort()).toEqual(
      [FRIEND, THIRD].sort(),
    );

    // And the stewardship is real, not cosmetic.
    await expect(
      w.svc.update(FRIEND, cmp.id, { name: 'Nope' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const renamed = await w.svc.update(THIRD, cmp.id, {
      name: 'Ours now',
    } as never);
    expect(renamed.name).toBe('Ours now');
    await expect(w.svc.remove(THIRD, cmp.id)).resolves.toBeUndefined();
  });

  it('gives stewardship back when the person who started it returns', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND] },
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const iAmSteward = async (uid: string) =>
      (await w.svc.get(uid, cmp.id)).members.some(
        (m) => m.user.id === uid && m.role === 'owner',
      );

    w.circles.set('c-1', [FRIEND]);
    expect(await iAmSteward(FRIEND)).toBe(true);

    // Derived, not written: a temporary absence must not permanently hand away
    // somebody's comparison, the same way a lapsed friendship does not delete
    // one.
    w.circles.set('c-1', [OWNER, FRIEND]);
    expect(await iAmSteward(FRIEND)).toBe(false);
    expect(await iAmSteward(OWNER)).toBe(true);
    await expect(
      w.svc.update(FRIEND, cmp.id, { name: 'Nope' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('never lets the payload reveal that a blocked person is still here running it', async () => {
    // The residue the split was made for. Steward S is hidden from V by a
    // block; naming S in `owner` would hand V an id they already hold — it is
    // in their own block list — and thereby announce that S is still present.
    // Marking a visible steward would leak the same fact by ABSENCE: an
    // accepted, live viewer seeing no `role: 'owner'` anywhere could only
    // conclude the steward was hidden from them.
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: {
        [OWNER]: { 't-owner': {} },
        [FRIEND]: { 't-friend': {} },
        [THIRD]: { 't-third': {} },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);
    w.block(FRIEND, OWNER);

    const seen = await w.svc.get(FRIEND, cmp.id);
    // The creator's id ships, because it is a historical fact — but the creator
    // IS the steward here, so this is precisely the case where naming the
    // steward would have leaked. It reads the same as any other comparison.
    expect(seen.owner).toBe(OWNER);
    expect(seen.members.map((m) => m.user.id).sort()).toEqual(
      [FRIEND, THIRD].sort(),
    );
    // Absence is uninformative: a non-steward viewer sees no `role: 'owner'`
    // whether or not a block is involved, which is what makes it say nothing.
    expect(seen.members.find((m) => m.role === 'owner')).toBeUndefined();
    const unblocked = await w.svc.get(THIRD, cmp.id);
    expect(unblocked.members.find((m) => m.role === 'owner')).toBeUndefined();

    // And the flag still means what it must for the person it is about.
    expect(
      (await w.svc.get(OWNER, cmp.id)).members.find((m) => m.role === 'owner')
        ?.user.id,
    ).toBe(OWNER);
  });

  it('never offers an affordance the server would refuse', async () => {
    // The property that rules out a per-viewer steward: `role` is computed from
    // the SAME steward `requireSteward` enforces, so a rendered button cannot
    // 403.
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND] },
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    for (const stage of [
      () => w.circles.set('c-1', [OWNER, FRIEND]),
      () => w.circles.set('c-1', [FRIEND]),
    ]) {
      stage();
      for (const uid of [OWNER, FRIEND]) {
        const view = await w.svc.get(uid, cmp.id).catch(() => null);
        if (!view) continue;
        const flagged = view.members.some(
          (m) => m.user.id === uid && m.role === 'owner',
        );
        const allowed = await w.svc
          .update(uid, cmp.id, { name: 'Probe' } as never)
          .then(() => true)
          .catch(() => false);
        expect(flagged).toBe(allowed);
      }
    }
  });

  it('lets an heir leave — only the person who started it has to delete instead', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND] },
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    w.circles.set('c-1', [FRIEND]);
    expect(
      (await w.svc.get(FRIEND, cmp.id)).members.find(
        (m) => m.user.id === FRIEND,
      )?.role,
    ).toBe('owner');

    // An heir never asked to look after this. Cornering them into "delete it or
    // stay in it forever" would be a worse trap than the one being fixed.
    await expect(w.svc.leave(FRIEND, cmp.id)).resolves.toBeUndefined();
    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
  });

  it('sends the owner to delete rather than leave, and lets everybody else go', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    await expect(w.svc.leave(OWNER, cmp.id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await w.svc.leave(FRIEND, cmp.id);
    // Leaving removes the row outright — there is no "declined" to read back.
    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
    await expect(w.svc.get(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('takes the member rows with the comparison when the owner deletes it', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    w.emitted.length = 0;

    await w.svc.remove(OWNER, cmp.id);
    expect(w.comparisons.size).toBe(0);
    expect([...w.members.values()]).toEqual([]);
    // The other side has to be told while there is still somebody to tell.
    expect(w.emitted.flatMap((e) => e.ids)).toEqual([FRIEND]);
  });

  it('clears the shared goal on an explicit null and leaves it alone when absent', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq({ target: 8 }) as never);
    expect(cmp.target).toBe(8);

    const renamed = await w.svc.update(OWNER, cmp.id, {
      name: 'Glasses',
    } as never);
    expect(renamed.target).toBe(8);

    const cleared = await w.svc.update(OWNER, cmp.id, {
      target: null,
    } as never);
    // A group that stops measuring itself against a number must be able to.
    expect(cleared.target).toBeUndefined();
    expect(cleared.name).toBe('Glasses');
  });

  // ── Inviting ──────────────────────────────────────────────────────────────

  it('adds only people already in the audience, and says nothing about the rest', async () => {
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    const after = await w.svc.invite(OWNER, cmp.id, {
      userIds: [THIRD, STRANGER, 'u-nobody'],
    } as never);
    await settle();

    expect(after.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND, THIRD].sort(),
    );
    // No throw for the ids that did not qualify: an error per id would answer
    // "does this account exist" for anybody who cared to ask.
    expect(w.members.get(memberKey(cmp.id, STRANGER))).toBeUndefined();
    const invited = w.pushes.flatMap((p) => p.ids);
    expect(invited).not.toContain(STRANGER);
    expect(invited).toContain(THIRD);
  });

  it('does not invite the same person twice', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    const after = await w.svc.invite(OWNER, cmp.id, {
      userIds: [FRIEND],
    } as never);
    expect(after.members).toHaveLength(2);
    // The re-invite must not knock an accepted member back to pending.
    expect(after.members.find((m) => m.user.id === FRIEND)?.status).toBe(
      'accepted',
    );
  });

  // ── Notifications ─────────────────────────────────────────────────────────

  it('tells the invitee under the comparisons category, and the inviter when they join', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    expect(w.pushes).toHaveLength(1);
    expect(w.pushes[0].ids).toEqual([FRIEND]);
    expect(w.pushes[0].category).toBe('comparisons');
    // The kind is what a tap routes on, and it is not the category: both
    // routers send `comparison` + `entityId` to `/social/compare/<id>`, while
    // `planTogether` — which these two pushes used to say — lands on `/social`.
    // Pin both halves of the pair, or the id can go on travelling under a kind
    // nothing routes to the comparison.
    expect(w.pushes[0].payload.data.kind).toBe('comparison');
    expect(w.pushes[0].payload.data.entityId).toBe(cmp.id);

    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await settle();
    expect(w.pushes).toHaveLength(2);
    expect(w.pushes[1].ids).toEqual([OWNER]);
    expect(w.pushes[1].category).toBe('comparisons');
    expect(w.pushes[1].payload.data.kind).toBe('comparison');
    expect(w.pushes[1].payload.data.entityId).toBe(cmp.id);
  });

  it('refuses to start a comparison with somebody you blocked, even if the friendship survived', async () => {
    // Blocking severs the friendship, so this is normally unreachable — but
    // `ModerationService.block` swallows a failed sever, and a surviving edge
    // must not become a door back in.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    w.block(OWNER, FRIEND);
    await expect(
      w.svc.create(OWNER, friendReq() as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await settle();
    expect(w.pushes).toHaveLength(0);
  });

  it('leaves a blocked circle-mate out of the arrangement entirely, not just out of the push', async () => {
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: { [OWNER]: { 't-owner': {} } },
      blocks: [[OWNER, FRIEND]],
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await settle();
    // Suppressing the push was never enough on its own: without this the
    // invitation ROW lands, and a pending arrangement about the blocker's daily
    // numbers turns up in the blocked person's list.
    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
    expect(w.members.get(memberKey(cmp.id, THIRD))?.status).toBe('pending');
    expect(w.pushes.flatMap((p) => p.ids)).toEqual([THIRD]);
  });

  it('skips a blocked id on invite, in the same silence as any other that does not qualify', async () => {
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} } },
      blocks: [[OWNER, THIRD]],
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const after = await w.svc.invite(OWNER, cmp.id, {
      userIds: [THIRD],
    } as never);
    await settle();
    expect(after.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(w.members.get(memberKey(cmp.id, THIRD))).toBeUndefined();
  });

  // ── The chart ─────────────────────────────────────────────────────────────

  it('reads typical as the median of POSITIVE days, and never lets a zero count as one', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: {
          't-owner': {
            '2026-08-01': 12,
            // A stored zero is an UN-LOGGED day. Left in, it halves the median
            // and brands somebody who simply did not record anything.
            '2026-08-02': 0,
            '2026-08-03': 14,
            // Outside the window entirely.
            '2026-07-01': 99,
          },
        },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    const mine = chart.series[0];
    expect(Object.keys(mine.counts).sort()).toEqual([
      '2026-08-01',
      '2026-08-03',
    ]);
    expect(mine.typical).toBe(13);
    expect(mine.total).toBe(26);
    expect(chart.from).toBe('2026-08-01');
    expect(chart.to).toBe('2026-08-07');
  });

  it('keeps a member who has logged nothing in the picture, with nothing to say about them', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 5 } },
        [FRIEND]: { 't-friend': {} },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    const quiet = chart.series.find((s) => s.userId === FRIEND);
    expect(quiet).toBeDefined();
    expect(quiet?.counts).toEqual({});
    expect(quiet?.typical).toBe(0);
    expect(quiet?.total).toBe(0);
    // Absence is absence: it is never a verdict about a person.
    expect(quiet?.aboveAxis).toBe(false);
  });

  it('fits the axis to what most people logged and clamps the one enormous series', async () => {
    // Four people logging twelve and one logging twenty — the case of record.
    const days = [
      '2026-08-01',
      '2026-08-02',
      '2026-08-03',
      '2026-08-04',
      '2026-08-05',
    ];
    const at = (v: number) => Object.fromEntries(days.map((d) => [d, v]));
    const crowd = ['u-a', 'u-b', 'u-c', 'u-d'];
    const w = build({
      circles: { 'c-1': [OWNER, ...crowd] },
      trackers: {
        [OWNER]: { 't-owner': at(20) },
        ...Object.fromEntries(crowd.map((u) => [u, { [`t-${u}`]: at(12) }])),
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    for (const u of crowd) {
      await w.svc.accept(u, cmp.id, { trackerId: `t-${u}` } as never);
    }

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-31',
      0,
    );
    // Nobody has set a goal — theirs or the group's — so there is nothing to be
    // a fraction OF and the chart is drawn in the raw numbers, exactly as it
    // always was. Pinned, because every assertion below is in glasses.
    expect(chart.band.axis).toBe('value');
    expect(chart.series.every((s) => s.goal === undefined)).toBe(true);
    // The axis stays where the data lives rather than stretching to the twenty.
    expect(chart.band.center).toBe(12);
    expect(chart.band.high).toBe(12);
    expect(chart.band.axisMax).toBeLessThan(20);
    expect(chart.band.hasOutliers).toBe(true);

    const big = chart.series.find((s) => s.userId === OWNER);
    expect(big?.aboveAxis).toBe(true);
    // Everybody else's ordinary day is still drawn to scale, and unlabelled.
    for (const u of crowd) {
      expect(chart.series.find((s) => s.userId === u)?.aboveAxis).toBe(false);
    }
    // Every off-axis point belongs to the one off-axis series, and carries the
    // real number so the renderer never has to re-derive it.
    expect(new Set(chart.outlierPoints.map((p) => p.userId))).toEqual(
      new Set([OWNER]),
    );
    expect(chart.outlierPoints).toHaveLength(days.length);
    expect(chart.outlierPoints.every((p) => p.value === 20)).toBe(true);
  });

  it('never lets the axis end below the goal the group agreed on', async () => {
    // A VALUE-mode property, and it has to be pinned there deliberately now:
    // a shared target that reaches every participant gives every one of them a
    // goal, which is fraction mode, where there is no shared number left for an
    // axis to clear. The one participant here counts in litres against a
    // comparison stated in cups, so the shared 8 is not honestly applicable to
    // them (`memberCriterion` rule 3) — they have no goal, the chart stays in
    // raw values, and the group's number is still the floor under the axis.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': { '2026-08-01': 2 } } },
      trackerMeta: { [`${OWNER}~t-owner`]: { unit: 'litres' } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ unit: 'cups', target: 8 }) as never,
    );
    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.band.axis).toBe('value');
    expect(chart.series[0].goal).toBeUndefined();
    expect(chart.band.axisMax).toBeGreaterThanOrEqual(8);
  });

  it('computes a derived member through the derive path, not their stored counts', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': { '2026-08-01': 1 } } },
      derived: { [FRIEND]: ['t-rhythm'] },
      derivedSeries: {
        [`${FRIEND}~t-rhythm`]: { '2026-08-01': 6, '2026-08-02': 0 },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-rhythm' } as never);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      -330,
    );
    // Nothing is stored for a derived tracker, so reading `data.counts` would
    // silently draw an empty series for a member who is logging every day.
    expect(w.trackerService.series).toHaveBeenCalledWith(
      FRIEND,
      't-rhythm',
      '2026-08-01',
      '2026-08-07',
      -330,
    );
    const theirs = chart.series.find((s) => s.userId === FRIEND);
    expect(theirs?.counts).toEqual({ '2026-08-01': 6 });
    expect(theirs?.total).toBe(6);
  });

  it('keeps a member whose tracker has since been deleted, with nothing to show', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    w.trackers.delete(`${FRIEND}~t-friend`);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series.find((s) => s.userId === FRIEND)?.counts).toEqual({});
  });

  // ── Each person's own criterion, and the axis it decides ──────────────────
  //
  // A comparison used to impose one unit and one goal on everybody, so "12
  // cups" and "3 litres" could not both be true. Each member's criterion is
  // resolved from their OWN bound tracker now, and when every member the chart
  // can draw has one, the whole thing is drawn in fractions of each person's
  // own day — so finishing your day sits at the same height as finishing mine,
  // whatever either of us measures it in. Nobody is left out of the picture for
  // not having set a goal: one member without one takes the chart back to raw
  // numbers rather than dropping them from it.

  it('resolves each member their own unit and goal, in their own terms', async () => {
    // `memberCriterion`'s four rules, seen from the wire, in one comparison:
    // your own target wins, the shared one fills in behind it, a tracker that
    // names a DIFFERENT unit gets no fallback (a 12 that meant cups must never
    // print as "of 12 litres"), and a target of zero is a real thing to have
    // set that still cannot be a denominator.
    const crowd = ['u-own', 'u-shared', 'u-clash', 'u-zero'];
    const w = build({
      circles: { 'c-1': [OWNER, ...crowd] },
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 5 } },
        ...Object.fromEntries(
          crowd.map((u) => [u, { [`t-${u}`]: { '2026-08-01': 5 } }]),
        ),
      },
      trackerMeta: {
        'u-own~t-u-own': { unit: 'cups', target: 12 },
        // Names nothing of its own: the shared pair applies whole.
        'u-shared~t-u-shared': {},
        'u-clash~t-u-clash': { unit: 'litres' },
        'u-zero~t-u-zero': { target: 0 },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({
        scope: 'circle',
        audienceId: 'c-1',
        unit: 'cups',
        target: 10,
      }) as never,
    );
    for (const u of crowd) {
      await w.svc.accept(u, cmp.id, { trackerId: `t-${u}` } as never);
    }

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    const criterion = Object.fromEntries(
      chart.series.map((s) => [s.userId, [s.unit, s.goal]]),
    );
    expect(criterion).toEqual({
      // Rule 2 — their own target decides alone, and the shared 10 is not
      // consulted at all.
      'u-own': ['cups', 12],
      // Rule 3 — the shared default, where it can honestly be applied.
      'u-shared': ['cups', 10],
      // Rule 3 refused: their unit is their own, and no goal comes with it.
      'u-clash': ['litres', undefined],
      // Rule 2 with a zero: an abstinence goal is not a denominator.
      'u-zero': ['cups', undefined],
      [OWNER]: ['cups', 10],
    });
    // Two of them have no goal, so nobody is drawn in fractions — and neither
    // of the two is dropped for it.
    expect(chart.band.axis).toBe('value');
    expect(chart.series.map((s) => s.userId).sort()).toEqual(
      [OWNER, ...crowd].sort(),
    );
  });

  it('draws two people who finished their own day at the same height, in different units', async () => {
    // The whole point of the second axis. Twelve cups and eight litres are not
    // convertible and nothing here converts them: each person's days are
    // divided by their OWN goal, so a finished day is 1.0 for both of them.
    const days = ['2026-08-01', '2026-08-02', '2026-08-03'];
    const at = (v: number) => Object.fromEntries(days.map((d) => [d, v]));
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': at(12) },
        [FRIEND]: { 't-friend': at(8) },
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 },
        [`${FRIEND}~t-friend`]: { unit: 'litres', target: 8 },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.band.axis).toBe('fraction');
    // A finished day, whatever it is measured in.
    expect(chart.band.center).toBe(1);
    expect(chart.band.high).toBe(1);
    // The goal line is on the chart with room above it — 1.0 of 1.25.
    expect(chart.band.axisMax).toBe(1.25);
    expect(chart.band.hasOutliers).toBe(false);
    // And every number a person reads is still raw and still in their own unit.
    const mine = chart.series.find((s) => s.userId === OWNER);
    const theirs = chart.series.find((s) => s.userId === FRIEND);
    expect([mine?.unit, mine?.goal, mine?.typical]).toEqual(['cups', 12, 12]);
    expect([theirs?.unit, theirs?.goal, theirs?.typical]).toEqual([
      'litres',
      8,
      8,
    ]);
    expect(mine?.counts).toEqual(at(12));
    expect(theirs?.counts).toEqual(at(8));
    expect(mine?.aboveAxis).toBe(false);
    expect(theirs?.aboveAxis).toBe(false);
  });

  it('falls back to raw values rather than leaving out the member with no goal', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12, '2026-08-02': 12 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 4, '2026-08-02': 4 } },
      },
      trackerMeta: { [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.band.axis).toBe('value');
    // The band is in glasses, not in fractions of anybody's day: the median of
    // [12, 12, 4, 4] is 8, which is a number nobody would recognise on a
    // normalised axis.
    expect(chart.band.center).toBe(8);
    // Both of them are in the picture, and the one with a goal keeps it.
    expect(chart.series.find((s) => s.userId === OWNER)?.goal).toBe(12);
    expect(chart.series.find((s) => s.userId === FRIEND)?.goal).toBeUndefined();
    expect(chart.series).toHaveLength(2);
  });

  it('lets a goal-less member hold the chart in values even having logged nothing at all', async () => {
    // The reason the gate asks about the TRACKER and not about the days: a
    // member who has logged nothing yet may log tomorrow, and an axis that
    // could not accommodate them would have to change the moment they did.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12 } },
        [FRIEND]: { 't-friend': {} },
      },
      trackerMeta: { [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.band.axis).toBe('value');
    const quiet = chart.series.find((s) => s.userId === FRIEND);
    expect(quiet?.counts).toEqual({});
    expect(quiet?.goal).toBeUndefined();
    expect(quiet?.aboveAxis).toBe(false);
  });

  it('does not let a member whose tracker is gone hold the chart in values', async () => {
    // They have an empty series forever, so deciding the whole group's axis on
    // a record that no longer exists would be deciding it on nothing. They stay
    // in the picture all the same — losing a tracker is not leaving.
    const days = ['2026-08-01', '2026-08-02'];
    const at = (v: number) => Object.fromEntries(days.map((d) => [d, v]));
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': at(12) },
        [FRIEND]: { 't-friend': at(4) },
      },
      trackerMeta: { [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const window = ['2026-08-01', '2026-08-07'] as const;
    // While their goal-less tracker is live it holds the whole chart in values…
    expect((await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis).toBe(
      'value',
    );

    w.trackers.delete(`${FRIEND}~t-friend`);

    const chart = await w.svc.series(OWNER, cmp.id, ...window, 0);
    expect(chart.band.axis).toBe('fraction');
    const gone = chart.series.find((s) => s.userId === FRIEND);
    expect(gone).toBeDefined();
    expect(gone?.counts).toEqual({});
    expect(gone?.goal).toBeUndefined();
    // Nothing to place on the axis, and nothing said about them for it.
    expect(gone?.aboveAxis).toBe(false);
    expect(chart.outlierPoints.map((p) => p.userId)).not.toContain(FRIEND);
  });

  it('keeps a chart with nobody contributing to it in raw values', async () => {
    // The other half of the gate, and the reason it asks whether anybody is
    // drawn at all: one person logging with everybody else keeping them honest
    // is a whole arrangement, and it becomes a chart of watchers alone the
    // moment that person's circle membership lapses. There is no cloud, no
    // criterion and nobody to anchor a fraction to, so the honest answer is the
    // axis this feature always had — and a drawable one, never zero-height.
    const w = build({
      circles: { 'c-1': [OWNER, WATCHER] },
      trackers: { [OWNER]: { 't-owner': { '2026-08-01': 3 } } },
      trackerMeta: { [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({
        scope: 'circle',
        audienceId: 'c-1',
        inviteAs: 'watcher',
      }) as never,
    );
    await w.svc.accept(WATCHER, cmp.id, {} as never);

    w.circles.set('c-1', [WATCHER]);

    const chart = await w.svc.series(
      WATCHER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series).toEqual([]);
    expect(chart.band.axis).toBe('value');
    expect(chart.band.axisMax).toBeGreaterThan(0);
    expect(chart.outlierPoints).toEqual([]);
  });

  it('stamps values, not fractions, when every bound tracker has been deleted', async () => {
    // Everybody is a member, nobody is drawable, and the gate's "does this
    // person hold the chart in values" question has nobody left to ask. The
    // stamp is the whole point of this test — without asserting it the case
    // passes under either answer, and this one is a truth claim: no goal was
    // resolved for anybody and nothing was divided by anything, so calling the
    // result fractions of each contributor's own day would describe a
    // computation that did not happen and put a 1.0 finished-day line on the
    // chart referring to nobody.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 8 } },
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 },
        [`${FRIEND}~t-friend`]: { unit: 'litres', target: 8 },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    w.trackers.delete(`${OWNER}~t-owner`);
    w.trackers.delete(`${FRIEND}~t-friend`);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.band.axis).toBe('value');
    // Nobody's goal survived the deletions, which is why the stamp above is the
    // honest one: there is nothing here to be a fraction of.
    expect(chart.series.every((s) => s.goal === undefined)).toBe(true);
    // Still both of them, still in the comparison — losing a tracker is not
    // leaving one.
    expect(chart.series.map((s) => s.userId).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(chart.series.every((s) => s.typical === 0)).toBe(true);
    expect(chart.series.every((s) => s.aboveAxis === false)).toBe(true);
    expect(chart.band.axisMax).toBeGreaterThan(0);
    expect(chart.outlierPoints).toEqual([]);
  });

  it('fails a broken tracker read toward the axis that claims less', async () => {
    // A read that THREW is a fact about a database, not about whether this
    // person has a goal — their tracker may be sitting there with one on it.
    //
    // The axis moves either way, and this test walks the movement rather than
    // denying it: fractions, a broken read, values, and back. What is under
    // test is the DIRECTION. Resolving no criterion can only fall back to the
    // mode that claims nothing. The rejected policy — call the failure a
    // deletion — goes the other way in exactly this fixture: it takes the
    // member out of the vote, holds the chart in fractions, and prints their
    // row as "of 10 cups" from the shared pair, against somebody whose real
    // goal is 8 litres. That is the lie in the product's own voice that
    // `memberCriterion` refuses, arrived at by a different door.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 8 } },
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 },
        [`${FRIEND}~t-friend`]: { unit: 'litres', target: 8 },
      },
    });
    // The comparison carries a shared pair, which is what makes the two
    // failures distinguishable at all: a member the server BELIEVES has no
    // tracker takes that pair as their criterion, so an implementation that
    // resolves one for an unreachable tracker would hand them a goal of 10 and
    // put the chart straight back into fractions on somebody's guess.
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ unit: 'cups', target: 10 }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const window = ['2026-08-01', '2026-08-07'] as const;
    expect((await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis).toBe(
      'fraction',
    );

    w.breakRead(FRIEND, 't-friend');

    const during = await w.svc.series(OWNER, cmp.id, ...window, 0);
    expect(during.band.axis).toBe('value');
    // They are still in the picture, with nothing to show and — this is the
    // part that matters — no criterion invented on their behalf.
    const theirs = during.series.find((s) => s.userId === FRIEND);
    expect(theirs?.counts).toEqual({});
    expect(theirs?.goal).toBeUndefined();
    expect(theirs?.unit).toBeUndefined();
    expect(theirs?.aboveAxis).toBe(false);

    // And it is transient: the next read puts the chart back exactly as it was.
    w.healRead(FRIEND, 't-friend');
    expect((await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis).toBe(
      'fraction',
    );

    // The contrast that makes the distinction load-bearing. The same member,
    // the same empty series, deleted rather than unreachable: now the server
    // KNOWS they have nothing of their own, so the shared pair is honestly
    // theirs and they are out of the vote entirely — opposite answer, opposite
    // axis, from a series that looks identical.
    w.trackers.delete(`${FRIEND}~t-friend`);
    const after = await w.svc.series(OWNER, cmp.id, ...window, 0);
    expect(after.band.axis).toBe('fraction');
    const gone = after.series.find((s) => s.userId === FRIEND);
    expect(gone?.counts).toEqual({});
    expect([gone?.unit, gone?.goal]).toEqual(['cups', 10]);
  });

  it('normalises each member by their own goal before deciding what is off-scale', async () => {
    // The case of record, in mixed units: four people finishing a twelve-cup
    // day, and one logging five litres against a three-litre goal. On a raw
    // axis the 5 would be the smallest number in the room; against their own
    // day it is the one that stands apart, which is the whole reason the
    // fraction axis exists.
    const days = [
      '2026-08-01',
      '2026-08-02',
      '2026-08-03',
      '2026-08-04',
      '2026-08-05',
    ];
    const at = (v: number) => Object.fromEntries(days.map((d) => [d, v]));
    const crowd = ['u-a', 'u-b', 'u-c', 'u-d'];
    const w = build({
      circles: { 'c-1': [OWNER, ...crowd] },
      trackers: {
        [OWNER]: { 't-owner': at(5) },
        ...Object.fromEntries(crowd.map((u) => [u, { [`t-${u}`]: at(12) }])),
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'litres', target: 3 },
        ...Object.fromEntries(
          crowd.map((u) => [`${u}~t-${u}`, { unit: 'cups', target: 12 }]),
        ),
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    for (const u of crowd) {
      await w.svc.accept(u, cmp.id, { trackerId: `t-${u}` } as never);
    }

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-31',
      0,
    );
    expect(chart.band.axis).toBe('fraction');
    // The axis stays where most people's days are — a finished one — rather
    // than stretching to cover the 1.67.
    expect(chart.band.center).toBe(1);
    expect(chart.band.high).toBe(1);
    expect(chart.band.axisMax).toBe(1.25);
    expect(chart.band.hasOutliers).toBe(true);

    expect(chart.series.find((s) => s.userId === OWNER)?.aboveAxis).toBe(true);
    for (const u of crowd) {
      expect(chart.series.find((s) => s.userId === u)?.aboveAxis).toBe(false);
    }
    // Every off-axis point belongs to the one off-axis series, and carries the
    // RAW number in that member's own unit — five litres, never 1.67 and never
    // a percentage.
    expect(new Set(chart.outlierPoints.map((p) => p.userId))).toEqual(
      new Set([OWNER]),
    );
    expect(chart.outlierPoints).toHaveLength(days.length);
    expect(chart.outlierPoints.every((p) => p.value === 5)).toBe(true);
    // And the counts on the wire are the days as logged, in both modes.
    expect(chart.series.find((s) => s.userId === OWNER)?.counts).toEqual(at(5));
  });

  it('decides aboveAxis by dividing the typical it shipped, never by a second median', async () => {
    // `median(raw)/goal` and `median(raw/goal)` agree only up to floating-point
    // rounding, so a verdict landing within an ULP of `axisMax` could flip
    // between them. The authoritative one is the wire `typical` over the wire
    // `goal` — which makes the payload self-consistent, and that is the part a
    // reader can check: whatever a client re-derives from what it received must
    // reproduce the flag the server sent.
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 25, '2026-08-02': 7 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 3, '2026-08-02': 3 } },
        [THIRD]: { 't-third': { '2026-08-01': 3, '2026-08-02': 4 } },
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'min', target: 0.3 },
        [`${FRIEND}~t-friend`]: { unit: 'cups', target: 3 },
        [`${THIRD}~t-third`]: { unit: 'cups', target: 3 },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.band.axis).toBe('fraction');
    for (const s of chart.series) {
      expect(s.goal).toBeDefined();
      expect(s.aboveAxis).toBe(
        s.typical / (s.goal as number) > chart.band.axisMax,
      );
    }
    // The one whose ordinary day is many times their own goal is the one drawn
    // clamped; the two whose days sit near theirs are not.
    expect(chart.series.find((s) => s.userId === OWNER)?.aboveAxis).toBe(true);
    expect(chart.series.find((s) => s.userId === FRIEND)?.aboveAxis).toBe(
      false,
    );
    expect(chart.series.find((s) => s.userId === THIRD)?.aboveAxis).toBe(false);
  });

  it('gives two viewers different axes when a block hides the goal-less member from one of them', async () => {
    // The band was always per-viewer because the participant set is; the axis
    // is per-viewer for exactly the same reason, and this is the case where the
    // two viewers disagree about the SHAPE of the chart rather than about one
    // line in it. A cache key that omits the viewer is now a wrong axis as well
    // as a leak.
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 8 } },
        // No goal of their own, and no shared one to fall back on.
        [THIRD]: { 't-third': { '2026-08-01': 5 } },
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 },
        [`${FRIEND}~t-friend`]: { unit: 'litres', target: 8 },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);

    const window = ['2026-08-01', '2026-08-07'] as const;
    expect((await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis).toBe(
      'value',
    );

    w.block(OWNER, THIRD);

    // The member without a goal is no longer in this viewer's picture, so they
    // no longer hold this viewer's axis…
    expect((await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis).toBe(
      'fraction',
    );
    // …and the viewer who can still see all three gets the other axis, from the
    // same comparison over the same window. Both are correct.
    expect((await w.svc.series(FRIEND, cmp.id, ...window, 0)).band.axis).toBe(
      'value',
    );
  });

  it('never changes the axis because somebody logged a day', async () => {
    // The property that keeps a chart from lurching under people. The gate is a
    // question about goals and bindings, so a log — the one thing that happens
    // every day — can move a line and never the shape of the chart.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 4 } },
      },
      trackerMeta: { [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const window = ['2026-08-01', '2026-08-07'] as const;
    const axisNow = async () =>
      (await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis;

    expect(await axisNow()).toBe('value');
    // Days in every direction: a huge one, a tiny one, a first one for somebody
    // who had none.
    w.log(FRIEND, 't-friend', '2026-08-02', 400);
    w.log(OWNER, 't-owner', '2026-08-02', 1);
    expect(await axisNow()).toBe('value');

    // The control, so the assertion above is not passing for want of anything
    // ever changing: setting a goal of their own — from the ordinary tracker
    // form, which has no comparison anywhere in it — is what moves it.
    w.retarget(FRIEND, 't-friend', { target: 5 });
    expect(await axisNow()).toBe('fraction');

    // …and it does not move back on a log either.
    w.log(FRIEND, 't-friend', '2026-08-03', 900);
    expect(await axisNow()).toBe('fraction');
  });

  it('goes back to values when somebody without a goal joins, and forward again when they leave', async () => {
    // The other half of the same property: membership is one of the three
    // things that CAN move the axis, and it moves in both directions.
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
      ],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 12 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 8 } },
        [THIRD]: { 't-third': { '2026-08-01': 5 } },
      },
      trackerMeta: {
        [`${OWNER}~t-owner`]: { unit: 'cups', target: 12 },
        [`${FRIEND}~t-friend`]: { unit: 'litres', target: 8 },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    const window = ['2026-08-01', '2026-08-07'] as const;
    const axisNow = async () =>
      (await w.svc.series(OWNER, cmp.id, ...window, 0)).band.axis;
    expect(await axisNow()).toBe('fraction');

    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    await w.svc.accept(THIRD, cmp.id, { trackerId: 't-third' } as never);
    expect(await axisNow()).toBe('value');

    await w.svc.leave(THIRD, cmp.id);
    expect(await axisNow()).toBe('fraction');
  });

  it('refuses a nonsense or unbounded window', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(
      w.svc.series(OWNER, cmp.id, 'last tuesday', '2026-08-07', 0),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      w.svc.series(OWNER, cmp.id, '2026-08-07', '2026-08-01', 0),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      w.svc.series(OWNER, cmp.id, '2020-01-01', '2026-08-01', 0),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // ── Watchers: sharing without a trade ─────────────────────────────────────
  //
  // A watcher accepted an invitation to SEE, contributes no series, and can
  // later become a participant by binding a tracker. Every assertion below is
  // about one of the two consent questions: nobody is watched who did not
  // offer, and nobody watches who did not accept.

  it('writes the invited kind onto the pending row, so the invitation says what it is offering', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    // On the STORED row, before anybody has answered — which is what lets a
    // form know whether to ask for a tracker rather than find out by being
    // refused.
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('watcher');
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.status).toBe('pending');
    // And on the wire the invitee reads.
    const seen = await w.svc.get(FRIEND, cmp.id);
    expect(seen.members.find((m) => m.user.id === FRIEND)?.kind).toBe(
      'watcher',
    );
  });

  it('treats an absent inviteAs as participant, on create and on invite alike', async () => {
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    const seen = await w.svc.get(OWNER, cmp.id);
    expect(seen.members.map((m) => m.kind)).toEqual([
      'participant',
      'participant',
      'participant',
    ]);
  });

  it('keeps the creator a participant even when everybody else is invited to watch', async () => {
    // This is what stops a comparison existing with nobody having agreed to be
    // seen — and it is exactly the accountability arrangement: one person
    // logging, everybody else keeping them honest.
    const w = build({
      circles: { 'c-1': [OWNER, FRIEND, THIRD] },
      trackers: { [OWNER]: { 't-owner': { '2026-08-01': 3 } } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({
        scope: 'circle',
        audienceId: 'c-1',
        inviteAs: 'watcher',
      }) as never,
    );
    expect(w.members.get(memberKey(cmp.id, OWNER))?.kind).toBe('participant');
    expect(w.members.get(memberKey(cmp.id, OWNER))?.tracker).toBe('t-owner');
    expect(
      [FRIEND, THIRD].map((u) => w.members.get(memberKey(cmp.id, u))?.kind),
    ).toEqual(['watcher', 'watcher']);
  });

  it('invites at the kind the call asked for, one kind per invitation', async () => {
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
        [OWNER, WATCHER, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    await w.svc.invite(OWNER, cmp.id, {
      userIds: [WATCHER],
      inviteAs: 'watcher',
    } as never);
    expect(w.members.get(memberKey(cmp.id, THIRD))?.kind).toBe('participant');
    expect(w.members.get(memberKey(cmp.id, WATCHER))?.kind).toBe('watcher');
  });

  // The four ways an accept can pair with what was offered.

  it('lets somebody invited to participate join by sending a tracker', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('accepted');
    expect(row?.kind).toBe('participant');
    expect(row?.tracker).toBe('t-friend');
  });

  it('refuses an empty accept from somebody invited to participate, and changes nothing', async () => {
    // The rule the whole feature leans on: an absent field never quietly
    // converts anybody into a watcher. The arrangement the inviter offered does
    // not change because a body was empty.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(
      w.svc.accept(FRIEND, cmp.id, {} as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('pending');
    expect(row?.kind).toBe('participant');
    expect(row?.tracker).toBeUndefined();
  });

  it('lets somebody invited to watch join with nothing bound', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('accepted');
    expect(row?.kind).toBe('watcher');
    expect(row?.tracker).toBeUndefined();
    // And accepting is the whole of their consent: the chart opens to them.
    await expect(
      w.svc.series(FRIEND, cmp.id, '2026-08-01', '2026-08-07', 0),
    ).resolves.toBeDefined();
  });

  it('turns somebody invited to watch into a participant when they send a tracker', async () => {
    // The upgrade, and it is theirs to make: no promotion step, no owner
    // approval, and no moment in between where a bound tracker and a watching
    // kind are both true.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('accepted');
    expect(row?.kind).toBe('participant');
    expect(row?.tracker).toBe('t-friend');
  });

  it('leaves a watcher invitation offering the watcher door after a bind is turned down', async () => {
    // The whole point of recording the kind on the PENDING row: it says what
    // was offered until the person answers it. Binding is not an answer — it
    // never touches `status` — so letting it write `kind: 'participant'` would
    // close the door they were actually offered without them agreeing to be
    // seen, by a step they took before deciding anything.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );

    await expect(
      w.svc.bind(FRIEND, cmp.id, { trackerId: 't-friend' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.kind).toBe('watcher');
    expect(row?.status).toBe('pending');
    expect(row?.tracker).toBeUndefined();

    // …and the door that was offered still opens, which is the property the
    // refusal exists to keep.
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    const answered = w.members.get(memberKey(cmp.id, FRIEND));
    expect(answered?.kind).toBe('watcher');
    expect(answered?.status).toBe('accepted');
  });

  it('turns down a bind on an invitation to participate too, and names the step that settles it', async () => {
    // One rule for every unanswered invitation, not one per kind. Binding
    // cannot accept anybody, so a pending bind that "worked" left this person
    // exactly where it found them — invited, invisible to the chart, and
    // believing otherwise. The refusal points at the door that does the whole
    // thing in one act.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    const message = await refusal(
      w.svc.bind(FRIEND, cmp.id, { trackerId: 't-friend' } as never),
    );
    expect(message).toBe(
      'Accept the invitation first — the same tracker can come with it.',
    );
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.tracker).toBeUndefined();

    // And that door does take the tracker, so the refusal is directions rather
    // than a wall.
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    const answered = w.members.get(memberKey(cmp.id, FRIEND));
    expect(answered?.status).toBe('accepted');
    expect(answered?.tracker).toBe('t-friend');
  });

  it('lets a watcher who already accepted become a participant later', async () => {
    // The same upgrade taken slowly: watch first, contribute when ready.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    const window = ['2026-08-01', '2026-08-07'] as const;
    expect(
      (await w.svc.series(OWNER, cmp.id, ...window, 0)).series.map(
        (s) => s.userId,
      ),
    ).toEqual([OWNER]);

    await w.svc.bind(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('participant');
    expect(
      (await w.svc.series(OWNER, cmp.id, ...window, 0)).series
        .map((s) => s.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND].sort());
  });

  // ── No downgrade: the one direction that does not move ────────────────────

  it('refuses to let a participant stop contributing while carrying on reading', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);

    // The only two doors that touch a member's own kind, both closed in this
    // direction. An empty accept is refused…
    await expect(
      w.svc.accept(FRIEND, cmp.id, {} as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    // …and there is no bind body that spells "unbind", so nothing gets through
    // by omitting the tracker there either.
    await expect(
      w.svc.bind(FRIEND, cmp.id, {} as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.kind).toBe('participant');
    expect(row?.tracker).toBe('t-friend');
  });

  it('offers the way out rather than a shrug when a participant asks to stop', async () => {
    // Warm and true: leaving is the honest exit, and it is available. The
    // refusal must not read as "that is not allowed" with no door named.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    expect(await refusal(w.svc.accept(FRIEND, cmp.id, {} as never))).toContain(
      'leave',
    );
    await expect(w.svc.leave(FRIEND, cmp.id)).resolves.toBeUndefined();
  });

  it('keeps a participant whose tracker was deleted a participant, with an empty series', async () => {
    // Absence is absence. Losing a tracker is not a downgrade, and the row must
    // not drift toward one — they are still contributing to this comparison,
    // and their line comes back the moment they bind again.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    w.trackers.delete(`${FRIEND}~t-friend`);

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series.find((s) => s.userId === FRIEND)?.counts).toEqual({});
    expect(
      chart.comparison.members.find((m) => m.user.id === FRIEND)?.kind,
    ).toBe('participant');
  });

  it('lets a watcher who taps accept twice settle, writing nothing the second time', async () => {
    // Asserted on the SIDE EFFECTS, not just on the resulting kind. Returning
    // early is the whole of what the guard does, and a version that fell
    // through would leave the same kind behind while re-writing the row and
    // buzzing somebody — so resulting state alone cannot tell the two apart.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    await settle();

    // Age the row to a sentinel, so a restamp is unmistakable rather than a
    // race against the millisecond the test happens to run in.
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    (row as { joinedAt: string }).joinedAt = JOINED_LONG_AGO;
    w.pushes.length = 0;
    w.emitted.length = 0;

    await expect(
      w.svc.accept(FRIEND, cmp.id, {} as never),
    ).resolves.toBeDefined();
    await settle();

    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('watcher');
    // `joinedAt` is load-bearing well past display order: `stewardOf` hands the
    // comparison to the earliest-joined live member, so a redundant tap that
    // re-stamped it would quietly move somebody down the succession for having
    // answered twice.
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.joinedAt).toBe(
      JOINED_LONG_AGO,
    );
    // And nothing happened, so nobody is told anything: no push to the steward
    // about a person they already know joined, and no live nudge about a chart
    // that did not move.
    expect(w.pushes).toEqual([]);
    expect(w.emitted).toEqual([]);
  });

  it('treats an accept from somebody already in as a rebind, not a second joining', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': {} },
        [FRIEND]: { 't-friend': {}, 't-other': {} },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await settle();

    const row = w.members.get(memberKey(cmp.id, FRIEND));
    (row as { joinedAt: string }).joinedAt = JOINED_LONG_AGO;
    w.pushes.length = 0;
    w.emitted.length = 0;

    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-other' } as never);
    await settle();

    // The swap lands…
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.tracker).toBe('t-other');
    // …as a rebind. They joined once, and the row still says when.
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.joinedAt).toBe(
      JOINED_LONG_AGO,
    );
    // Swapping which tracker feeds a comparison is a live chart update, which
    // does go out…
    expect(w.emitted.flatMap((e) => e.ids)).toContain(OWNER);
    // …and never a buzz. "They joined" a second time would be an uninvited
    // notification about a thing that did not happen.
    expect(w.pushes).toEqual([]);
  });

  // ── The numbers are participants only ─────────────────────────────────────

  it('leaves a watcher out of the series, the band and the outliers entirely', async () => {
    // Proved by DIFFERENCE rather than by inspection: the same two participants
    // with and without a watcher alongside them must produce identical numbers,
    // down to the band edges and the axis top. A watcher who moved any of those
    // would be contributing to a chart they are only reading.
    const seed = {
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, WATCHER, 'accepted'],
      ] as Array<[string, string, 'accepted']>,
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3, '2026-08-02': 40 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 4, '2026-08-02': 5 } },
      },
    };
    const window = ['2026-08-01', '2026-08-07'] as const;

    const withWatcher = build(seed);
    const a = await withWatcher.svc.create(OWNER, friendReq() as never);
    await withWatcher.svc.invite(OWNER, a.id, {
      userIds: [WATCHER],
      inviteAs: 'watcher',
    } as never);
    await withWatcher.svc.accept(FRIEND, a.id, {
      trackerId: 't-friend',
    } as never);
    await withWatcher.svc.accept(WATCHER, a.id, {} as never);
    const charted = await withWatcher.svc.series(OWNER, a.id, ...window, 0);

    const without = build(seed);
    const b = await without.svc.create(OWNER, friendReq() as never);
    await without.svc.accept(FRIEND, b.id, { trackerId: 't-friend' } as never);
    const plain = await without.svc.series(OWNER, b.id, ...window, 0);

    // Compared by member rather than by position. Series order is joinedAt then
    // user id, and the two worlds reach the same state through a different
    // number of writes — so when two of them land inside one millisecond the
    // tie breaks on the id and the rows come back in the other order. That is
    // the documented tiebreak doing its job, not the watcher doing anything;
    // what is under test is the numbers.
    expect(byUser(charted.series)).toEqual(byUser(plain.series));
    expect(charted.band).toEqual(plain.band);
    expect(charted.outlierPoints).toEqual(plain.outlierPoints);
    // …and the watcher is in the comparison all the same. They are in the
    // members and nowhere in the numbers, which is the whole arrangement.
    expect(charted.comparison.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND, WATCHER].sort(),
    );
    expect(charted.series.map((s) => s.userId)).not.toContain(WATCHER);
  });

  it('keeps a watching row out of the series even if it somehow carries a tracker', async () => {
    // Defence in depth, and deliberately not reachable through any door the
    // service offers: `bind` and `acceptWithTracker` each write the tracker and
    // the kind in one statement, so no live path can produce this row. It is
    // pinned because the series filter is the LAST thing standing between a
    // stored inconsistency — a future write path, a restore, a hand-edited row
    // — and somebody's days going in front of people who never asked for them.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    w.members.set(memberKey(cmp.id, FRIEND), {
      ...(row as NonNullable<typeof row>),
      tracker: 't-friend',
    });

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series.map((s) => s.userId)).toEqual([OWNER]);
  });

  it('keeps an unanswered invitation out of the series even though it carries a tracker', async () => {
    // The accepted filter, on its own. Every other test in the row passes here
    // by construction — the kind is `participant`, the tracker is bound and
    // readable, the friendship is live and nobody is blocked — so the only
    // thing that can leave this member out is the status, and it must.
    //
    // Nothing writes this row any more — the guard on `bind` closed the route
    // that could, so this is defence in depth rather than a live case. Whether
    // one is STORED anywhere is a question about production data that this file
    // cannot answer, and the filter does not rest on the answer: it is the last
    // thing standing between a stored inconsistency and somebody's days going
    // in front of people who never asked for them.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('pending');
    expect(row?.kind).toBe('participant');
    w.members.set(memberKey(cmp.id, FRIEND), {
      ...(row as NonNullable<typeof row>),
      tracker: 't-friend',
    });

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series.map((s) => s.userId)).toEqual([OWNER]);
  });

  it('keeps an ACCEPTED participant with no tracker out of the series, with every neighbouring clause satisfied', async () => {
    // The binding clause on its own. Each of its neighbours already has a test —
    // `isComparisonParticipant(m.kind)` the watcher cases, `m.status` the
    // invitation case, `ctx.visible.has(m.user)` the block cases — but every one
    // of those leaves its member out through the clause it names, so none of
    // them notices `m.tracker` being deleted from the filter. Here every other
    // clause is arranged to PASS: accepted, participant, visible to this viewer,
    // and the viewer accepted. The pointer is the only thing left that can
    // exclude the row.
    //
    // Accepted-with-no-tracker is not reachable through this service — `bind`
    // and `acceptWithTracker` each write the tracker and the kind in one
    // statement, and accepting without one is the WATCHER door — so the row goes
    // straight into the store, exactly as the two cases above it do, and for the
    // same reason: the filter is the last thing standing between a stored
    // inconsistency and a member being drawn as a flat line they never logged.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    delete (row as { tracker?: string }).tracker;
    // Asserted, not assumed: a test that passed because one of THESE excluded
    // the row would be pinning a clause it does not name.
    expect(row?.status).toBe('accepted');
    expect(row?.kind).toBe('participant');

    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    // The members list filters on the visible set alone, so FRIEND appearing
    // here is the proof that `ctx.visible.has(m.user)` is not what dropped them.
    expect(chart.comparison.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(
      chart.comparison.members.find((m) => m.user.id === FRIEND)?.kind,
    ).toBe('participant');
    expect(chart.series.map((s) => s.userId)).toEqual([OWNER]);
  });

  it('reads a row written before watchers existed as a participant', async () => {
    // The back-compat case the predicate exists for, and the one no write path
    // can produce any more: every stored row that predates the `kind` column
    // belongs to somebody who was contributing, and a reader comparing
    // `kind === 'participant'` would drop every one of them out of the chart
    // they have been logging into — with nothing for a type checker to see,
    // because the column is optional on the row and absent parses fine.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: {
        [OWNER]: { 't-owner': { '2026-08-01': 3 } },
        [FRIEND]: { 't-friend': { '2026-08-01': 5 } },
      },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    // Age the rows back to before the column existed.
    for (const user of [OWNER, FRIEND]) {
      const row = w.members.get(memberKey(cmp.id, user));
      delete (row as { kind?: unknown }).kind;
    }

    const seen = await w.svc.get(OWNER, cmp.id);
    expect(seen.members.map((m) => m.kind)).toEqual([
      'participant',
      'participant',
    ]);
    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
    expect(chart.series.map((s) => s.userId).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
  });

  it('refuses an empty accept on an invitation that predates watchers', async () => {
    // The rows most exposed to this change: invitations already outstanding
    // when it ships. They carry no `kind`, and absent means participant —
    // somebody asked them to compare. Reading that absence as anything else
    // would convert every one of them into a watcher the moment they tapped
    // accept, which is the exact conversion this feature must never make
    // silently. That it is refused HERE and not by the schema is the point:
    // shape cannot see what a person was invited as.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const pending = w.members.get(memberKey(cmp.id, FRIEND));
    delete (pending as { kind?: unknown }).kind;

    await expect(
      w.svc.accept(FRIEND, cmp.id, {} as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.status).toBe('pending');

    // And the door that always was theirs still opens onto the right kind.
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('participant');
  });

  it('shows everybody their real kind, unlike trackerId and role', async () => {
    // `kind` is expressly NOT confined to the viewer's own row. Anyone whose
    // days are in this chart is owed the knowledge of who receives them — a
    // watcher the participants cannot pick out is the shape this feature exists
    // to avoid.
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, WATCHER, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.invite(OWNER, cmp.id, {
      userIds: [WATCHER],
      inviteAs: 'watcher',
    } as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(WATCHER, cmp.id, {} as never);

    for (const viewer of [OWNER, FRIEND, WATCHER]) {
      const seen = await w.svc.get(viewer, cmp.id);
      const kinds = Object.fromEntries(
        seen.members.map((m) => [m.user.id, m.kind]),
      );
      expect(kinds).toEqual({
        [OWNER]: 'participant',
        [FRIEND]: 'participant',
        [WATCHER]: 'watcher',
      });
      // The contrast: the two fields that ARE confined stay confined.
      expect(
        seen.members
          .filter((m) => m.trackerId !== undefined)
          .map((m) => m.user.id),
      ).toEqual(viewer === WATCHER ? [] : [viewer]);
    }
  });

  // ── A watcher can look after it ───────────────────────────────────────────

  it('lets stewardship fall to a watcher when nobody contributing is left', async () => {
    // Stewardship is who may rename and delete; kind is who is in the numbers.
    // Skipping watchers here would leave a comparison whose only live members
    // are watchers with no steward at all — unrenameable, undeletable, and
    // exactly the orphan stewardship exists to prevent.
    const w = build({
      circles: { 'c-1': [OWNER, WATCHER] },
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({
        scope: 'circle',
        audienceId: 'c-1',
        inviteAs: 'watcher',
      }) as never,
    );
    await w.svc.accept(WATCHER, cmp.id, {} as never);

    // While the creator is still here, the watcher is an ordinary member and
    // the server would refuse them — so the assertion below is stewardship
    // moving, not a flag that was always set.
    expect(
      (await w.svc.get(WATCHER, cmp.id)).members.find(
        (m) => m.user.id === WATCHER,
      )?.role,
    ).toBe('member');
    await expect(
      w.svc.update(WATCHER, cmp.id, { name: 'Ours' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);

    w.circles.set('c-1', [WATCHER]);

    expect(
      (await w.svc.get(WATCHER, cmp.id)).members.find(
        (m) => m.user.id === WATCHER,
      )?.role,
    ).toBe('owner');
    const renamed = await w.svc.update(WATCHER, cmp.id, {
      name: 'Ours',
    } as never);
    expect(renamed.name).toBe('Ours');
    await expect(w.svc.remove(WATCHER, cmp.id)).resolves.toBeUndefined();
    expect(w.comparisons.get(cmp.id)).toBeUndefined();
  });

  // ── What the pushes say ───────────────────────────────────────────────────

  it('does not ask somebody invited to watch to pick a tracker', async () => {
    // The invitation has one job: describe truthfully what is being asked for.
    // Telling a watcher to pick a tracker invents a task they do not have.
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    await w.svc.create(OWNER, friendReq({ inviteAs: 'watcher' }) as never);
    await settle();
    expect(w.pushes).toHaveLength(1);
    expect(w.pushes[0].ids).toEqual([FRIEND]);
    expect(w.pushes[0].payload.body).not.toMatch(/tracker/i);

    // Control: the same invitation at the other kind does say it.
    const p = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} } },
    });
    await p.svc.create(OWNER, friendReq() as never);
    await settle();
    expect(p.pushes[0].payload.body).toMatch(/tracker/i);
  });

  it('does not promise the steward a line on the chart when a watcher joins', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    w.pushes.length = 0;
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    await settle();
    expect(w.pushes).toHaveLength(1);
    expect(w.pushes[0].ids).toEqual([OWNER]);
    expect(w.pushes[0].payload.body).toBe('They are following along now.');

    // The same person, upgrading later, is the case where days DO start
    // arriving — and nothing tells the steward that until they do.
    w.pushes.length = 0;
    await w.svc.bind(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await settle();
    expect(w.pushes).toEqual([]);
  });

  // ── Live updates on the membership events ─────────────────────────────────

  it('tells the other side when somebody joins, and never the actor', async () => {
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    w.emitted.length = 0;
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    expect(w.emitted).toHaveLength(1);
    expect(w.emitted[0].ids).toEqual([OWNER]);
    expect(w.emitted[0].event.comparisonId).toBe(cmp.id);
  });

  it('nudges a watcher when a participant logs — they cannot refresh it themselves', async () => {
    // The audience least able to make the chart move on their own: a watcher
    // logs nothing, so every update they will ever see is somebody else's. The
    // fan-out that carries it lives on the log write path and is exercised in
    // full in comparison-fanout.spec.ts; this pins the membership half of it —
    // a watcher's row survives the accepted/live/visible filters that decide
    // who hears anything at all.
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, WATCHER, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.invite(OWNER, cmp.id, {
      userIds: [WATCHER],
      inviteAs: 'watcher',
    } as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await w.svc.accept(WATCHER, cmp.id, {} as never);
    w.emitted.length = 0;

    w.fanout.trackerChanged(OWNER, 't-owner');
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).toContain(WATCHER);
  });

  it('tells the person who left as well as the people who stayed', async () => {
    const w = build({
      friends: [
        [OWNER, FRIEND, 'accepted'],
        [OWNER, THIRD, 'accepted'],
      ],
      trackers: { [OWNER]: { 't-owner': {} }, [FRIEND]: { 't-friend': {} } },
    });
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    w.emitted.length = 0;

    await w.svc.leave(FRIEND, cmp.id);
    // Their own list has to drop it, and they are no longer in the rows.
    expect(new Set(w.emitted.flatMap((e) => e.ids))).toEqual(
      new Set([OWNER, THIRD, FRIEND]),
    );
  });
});
