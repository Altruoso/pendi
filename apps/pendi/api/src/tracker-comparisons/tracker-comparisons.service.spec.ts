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
    { id: string; source: string; data: { counts: Record<string, number> } }
  >();
  for (const [uid, owned] of Object.entries(seed.trackers ?? {})) {
    for (const [tid, counts] of Object.entries(owned)) {
      trackers.set(`${uid}~${tid}`, {
        id: tid,
        source: 'manual',
        data: { counts },
      });
    }
  }
  for (const [uid, ids] of Object.entries(seed.derived ?? {})) {
    for (const tid of ids) {
      trackers.set(`${uid}~${tid}`, {
        id: tid,
        source: 'derived',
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
    bind: jest.fn(async (cid: string, uid: string, tid: string) => {
      const row = members.get(memberKey(cid, uid));
      if (row) members.set(memberKey(cid, uid), { ...row, tracker: tid });
    }),
    acceptWithTracker: jest.fn(
      async (cid: string, uid: string, tid: string, at: string) => {
        const row = members.get(memberKey(cid, uid));
        if (row) {
          members.set(memberKey(cid, uid), {
            ...row,
            tracker: tid,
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
  const trackersRepo = {
    get: jest.fn(
      async (uid: string, tid: string) => trackers.get(`${uid}~${tid}`) ?? null,
    ),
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
    /** Break a friendship without deleting a thing else — the whole point. */
    unfriend: (a: string, b: string) => friends.delete(pairKey(a, b)),
    refriend: (a: string, b: string) => friends.set(pairKey(a, b), 'accepted'),
  };
}

/** Wait out the fire-and-forget `void this.push…` on the send paths. */
const settle = () => new Promise((r) => setImmediate(r));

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
    expect(w.pushes[0].payload.data.entityId).toBe(cmp.id);

    await w.svc.accept(FRIEND, cmp.id, { trackerId: 't-friend' } as never);
    await settle();
    expect(w.pushes).toHaveLength(2);
    expect(w.pushes[1].ids).toEqual([OWNER]);
    expect(w.pushes[1].category).toBe('comparisons');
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
    const w = build({
      friends: [[OWNER, FRIEND, 'accepted']],
      trackers: { [OWNER]: { 't-owner': { '2026-08-01': 2 } } },
    });
    const cmp = await w.svc.create(OWNER, friendReq({ target: 8 }) as never);
    const chart = await w.svc.series(
      OWNER,
      cmp.id,
      '2026-08-01',
      '2026-08-07',
      0,
    );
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
