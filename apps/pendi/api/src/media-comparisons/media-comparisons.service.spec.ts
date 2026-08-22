import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { MediaComparisonMemberRow, MediaComparisonRow } from '@pendi/data';
import { toChatNudgeData } from '@pendi/events';
import type { TrackedMedia } from '@pendi/types';
import { MediaComparisonFanoutService } from './media-comparison-fanout.service';
import { MediaComparisonsService } from './media-comparisons.service';

/**
 * Watching something together. Repositories are in-memory fakes rather than
 * one-question stubs because almost everything here turns on the SECOND read: a
 * membership row says somebody accepted, and the friendship row says whether
 * that acceptance still means anything today.
 *
 * `comparison-audience.spec.ts` proves the consent helpers fail closed; this
 * file proves the media service composes them, and where.
 */

const OWNER = 'u-owner';
const FRIEND = 'u-friend';
const THIRD = 'u-third';
const STRANGER = 'u-stranger';
/** Accepts, shows no progress of their own, and may still end up looking after
 *  the comparison. */
const WATCHER = 'u-watcher';

const pairKey = (a: string, b: string) => [a, b].sort().join('~');
const memberKey = (comparisonId: string, userId: string) =>
  `${comparisonId}~${userId}`;

/** Wait out the fire-and-forget `void this.push…` on the send paths. */
const settle = () => new Promise((r) => setImmediate(r));

/** Planted before an act that must not re-stamp it, far enough back that a
 *  restamp is unmistakable. */
const JOINED_LONG_AGO = '2020-01-01T00:00:00.000Z';

/** ONE catalog entry, which is the structural difference from a tracker
 *  comparison: two members' rows are two rows for THIS, not two unrelated
 *  records that share a name. */
const TITLE = { provider: 'anilist', externalId: 'a-1' } as const;

const OTHER_TITLE = { provider: 'anilist', externalId: 'a-2' } as const;

const mediaRow = (over: Partial<TrackedMedia> = {}): TrackedMedia =>
  ({
    id: 'm-x',
    kind: 'anime',
    provider: TITLE.provider,
    externalId: TITLE.externalId,
    title: 'Frieren',
    imageUrl: 'https://art.example/frieren.jpg',
    url: 'https://anilist.co/anime/1',
    meta: { episodes: 28 },
    watchedEpisodes: [],
    addedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as TrackedMedia;

interface Seed {
  /** `[a, b, status]` friendship edges. */
  friends?: Array<[string, string, 'accepted' | 'pending']>;
  /** circleId → member user ids. */
  circles?: Record<string, string[]>;
  /** userId → mediaId → overrides merged onto {@link mediaRow}. */
  media?: Record<string, Record<string, Partial<TrackedMedia>>>;
  /** `${userId}~${mediaId}` → the last local day the capture table saw. */
  lastDays?: Record<string, string>;
  /** `[a, b]` block pairs. Direction is irrelevant — a block is mutual-effect. */
  blocks?: Array<[string, string]>;
  /** userId → display name; defaults to the id. Only the one property that needs
   *  name order and id order to DISAGREE sets it. */
  names?: Record<string, string>;
}

function build(seed: Seed = {}) {
  const comparisons = new Map<string, MediaComparisonRow>();
  const members = new Map<string, MediaComparisonMemberRow>();
  const friends = new Map<string, string>();
  for (const [a, b, status] of seed.friends ?? []) {
    friends.set(pairKey(a, b), status);
  }
  const circles = new Map<string, string[]>(Object.entries(seed.circles ?? {}));
  const media = new Map<string, TrackedMedia>();
  for (const [uid, owned] of Object.entries(seed.media ?? {})) {
    for (const [mid, over] of Object.entries(owned)) {
      media.set(`${uid}~${mid}`, mediaRow({ id: mid, ...over }));
    }
  }

  let nextId = 1;
  const comparisonsRepo = {
    createRow: jest.fn(async (row: Omit<MediaComparisonRow, 'id'>) => {
      const created = { ...row, id: `mcmp${nextId++}` };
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
    listByTitle: jest.fn(async (provider: string, externalId: string) =>
      [...comparisons.values()].filter(
        (c) => c.provider === provider && c.externalId === externalId,
      ),
    ),
    patch: jest.fn(async (id: string, data: Record<string, unknown>) => {
      const current = comparisons.get(id);
      if (!current) return null;
      // MERGE stores an explicit null and `plain()` strips nulls on read, so a
      // nulled field comes back ABSENT.
      const next = { ...current, ...data } as Record<string, unknown>;
      for (const [k, v] of Object.entries(next)) {
        if (v === null) delete next[k];
      }
      const row = next as unknown as MediaComparisonRow;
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
    add: jest.fn(async (row: MediaComparisonMemberRow) => {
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
    listByMedia: jest.fn(async (uid: string, mid: string) =>
      [...members.values()].filter((m) => m.user === uid && m.media === mid),
    ),
    // Both binding writes set `kind` in the SAME statement the real repository
    // does; without it a watcher who binds would stay `kind: 'watcher'` here
    // while carrying a copy, and every kind assertion below would be testing the
    // harness's invention.
    bind: jest.fn(async (cid: string, uid: string, mid: string) => {
      const row = members.get(memberKey(cid, uid));
      if (row) {
        members.set(memberKey(cid, uid), {
          ...row,
          media: mid,
          kind: 'participant',
        });
      }
    }),
    acceptWithMedia: jest.fn(
      async (cid: string, uid: string, mid: string, at: string) => {
        const row = members.get(memberKey(cid, uid));
        if (row) {
          members.set(memberKey(cid, uid), {
            ...row,
            media: mid,
            kind: 'participant',
            status: 'accepted',
            joinedAt: at,
          });
        }
      },
    ),
    /** A WATCHER joining. `kind` is untouched, exactly as the real statement
     *  leaves it: the invitation settled it, and this call is the person
     *  agreeing to that arrangement. */
    acceptWithoutMedia: jest.fn(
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
    listFor: jest.fn(async (uid: string) =>
      [...friends.entries()].flatMap(([pair, status]) => {
        const [a, b] = pair.split('~');
        if (a !== uid && b !== uid) return [];
        return [{ requester: a, addressee: b, status }];
      }),
    ),
  };
  const circleMembersRepo = {
    get: jest.fn(async (cid: string, uid: string) =>
      circles.get(cid)?.includes(uid) ? { circle: cid, user: uid } : null,
    ),
    listByCircle: jest.fn(async (cid: string) =>
      (circles.get(cid) ?? []).map((user) => ({ circle: cid, user })),
    ),
  };
  const trackedRepo = {
    // Owner-scoped, exactly as the real one is: a row belonging to somebody
    // else is indistinguishable from one that does not exist.
    byId: jest.fn(async (uid: string, mid: string) => {
      const row = media.get(`${uid}~${mid}`);
      return row ? { ...row } : null;
    }),
    openCompanions: jest.fn(async () => [] as string[]),
  };
  const countersRepo = {
    lastDay: jest.fn(
      async (uid: string, _kind: string, ref: string) =>
        seed.lastDays?.[`${uid}~${ref}`],
    ),
  };
  const userResolver = {
    resolve: jest.fn(
      async (ids: string[]) =>
        new Map(
          [...new Set(ids)].map((id) => [
            id,
            {
              id,
              name: seed.names?.[id] ?? id,
              email: `${id}@example.test`,
            },
          ]),
        ),
    ),
  };
  const users = {
    publicById: jest.fn(async (id: string) => ({
      id,
      name: seed.names?.[id] ?? id,
      email: '',
    })),
  };
  // Blocks are mutual-effect and the repository answers symmetrically, so the
  // fake stores unordered pairs and reports every counterpart of whoever asks.
  const blockPairs = new Set<string>(
    (seed.blocks ?? []).map(([a, b]) => pairKey(a, b)),
  );
  let blocksBroken = false;
  const blocks = {
    blockedEitherWayIds: jest.fn(async (userId: string) => {
      if (blocksBroken) throw new Error('surreal is having a moment');
      return [...blockPairs].flatMap((pair) => {
        const [a, b] = pair.split('~');
        if (a === userId) return [b];
        if (b === userId) return [a];
        return [];
      });
    }),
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

  /** Every realtime frame that reached the socket, in order. The `type` is kept
   *  because this feature must never publish `comparison.changed`, whose id
   *  addresses the other table. */
  const emits: Array<{
    ids: string[];
    type: string;
    comparisonId: string;
  }> = [];
  const realtime = {
    emitToUsers: jest.fn(
      (ids: Iterable<string>, ev: { type: string; comparisonId: string }) => {
        emits.push({
          ids: [...ids],
          type: ev.type,
          comparisonId: ev.comparisonId,
        });
      },
    ),
  };
  // A REAL fan-out over the same fakes the reads use: it decides who may hear a
  // thing with the same two functions `loadForMember` filters a read with, so a
  // stub would let the two drift and every consent test below would pin half.
  const fanout = new MediaComparisonFanoutService(
    comparisonsRepo as never,
    membersRepo as never,
    friendshipsRepo as never,
    circleMembersRepo as never,
    blocks as never,
    realtime as never,
  );

  const svc = new MediaComparisonsService(
    comparisonsRepo as never,
    membersRepo as never,
    friendshipsRepo as never,
    circleMembersRepo as never,
    trackedRepo as never,
    countersRepo as never,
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
    media,
    trackedRepo,
    countersRepo,
    pushes,
    emits,
    blockPairs,
    /** A block landing mid-comparison, the way a real one does. */
    block: (a: string, b: string) => blockPairs.add(pairKey(a, b)),
    /** The block list unreadable, the way a database having a moment leaves it.
     *  Every read that depends on it must fail CLOSED. */
    breakBlocks: () => {
      blocksBroken = true;
    },
    /** The ordinary watchlist act, from a surface with no comparison in it. */
    mark: (uid: string, mid: string, episodes: number[]) => {
      const row = media.get(`${uid}~${mid}`);
      if (row)
        media.set(`${uid}~${mid}`, { ...row, watchedEpisodes: episodes });
    },
    /** What makes a binding DANGLE: adding the title back mints a new row id. */
    untrack: (uid: string, mid: string) => media.delete(`${uid}~${mid}`),
    /** Breaks the friendship and nothing else — the whole point. */
    unfriend: (a: string, b: string) => friends.delete(pairKey(a, b)),
    refriend: (a: string, b: string) => friends.set(pairKey(a, b), 'accepted'),
    /** Pins a member row's `joinedAt`, so order assertions pin the write rather
     *  than racing the millisecond the test runs in. */
    stamp: (cid: string, uid: string, joinedAt: string) => {
      const row = members.get(memberKey(cid, uid));
      if (!row) throw new Error(`no member row for ${uid}`);
      members.set(memberKey(cid, uid), { ...row, joinedAt });
    },
  };
}

/** The refusal a call produced, as a comparable string — for the cases where two
 *  different situations must answer IDENTICALLY. */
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
  mediaId: 'm-owner',
  ...over,
});

/** Two friends, each with their own copy of the same title. */
const twoFriends = (over: Seed = {}): Seed => ({
  friends: [[OWNER, FRIEND, 'accepted']],
  media: {
    [OWNER]: { 'm-owner': {} },
    [FRIEND]: { 'm-friend': {} },
  },
  ...over,
});

describe('MediaComparisonsService', () => {
  it('refuses to start on a media row that is not yours', async () => {
    const { svc } = build(twoFriends());
    await expect(
      svc.create(OWNER, friendReq({ mediaId: 'm-friend' }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to accept with a media row that is not yours', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(
      w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-owner' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to rebind onto a media row that is not yours', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await expect(
      w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-owner' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a copy of a DIFFERENT title, even though it is genuinely yours', async () => {
    // The gate with no tracker analogue: two members' rows here are two rows for
    // the SAME catalog entry, so a copy of something else would make one
    // comparison about two different stories.
    const w = build(
      twoFriends({
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {}, 'm-friend-other': OTHER_TITLE },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    await expect(
      w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend-other' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    // The rebind door is the one that decides whose progress everybody sees.
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await expect(
      w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend-other' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.media).toBe('m-friend');
  });

  it('refuses a friend comparison with somebody who has not accepted a friendship', async () => {
    const pending = build(
      twoFriends({ friends: [[OWNER, FRIEND, 'pending']] }),
    );
    await expect(
      pending.svc.create(OWNER, friendReq() as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const none = build(twoFriends({ friends: [] }));
    // A stranger id and a non-friend id must answer the SAME, so the error never
    // reports whether an account exists.
    const a = await refusal(none.svc.create(OWNER, friendReq() as never));
    const b = await refusal(
      none.svc.create(OWNER, friendReq({ audienceId: STRANGER }) as never),
    );
    expect(a).not.toBe('it went through');
    expect(a).toBe(b);
  });

  it('refuses yourself as the other side of a comparison', async () => {
    const { svc } = build(twoFriends());
    await expect(
      svc.create(OWNER, friendReq({ audienceId: OWNER }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a circle comparison in a circle you are not in', async () => {
    const { svc } = build(
      twoFriends({ circles: { 'c-1': [FRIEND, THIRD] } }), // OWNER absent
    );
    await expect(
      svc.create(
        OWNER,
        friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('invites every other member of the circle, and stores the circle as the audience', async () => {
    const w = build(twoFriends({ circles: { 'c-1': [OWNER, FRIEND, THIRD] } }));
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
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(cmp.audienceId).toBeUndefined();
    expect(w.comparisons.get(cmp.id)?.audienceId).toBeUndefined();
  });

  it('does not let a non-member read a comparison, or its progress', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    await expect(w.svc.get(STRANGER, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(w.svc.progress(STRANGER, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await w.svc.list(STRANGER)).toEqual([]);
  });

  it('answers a comparison that does not exist exactly as one you are not in', async () => {
    // Different answers would make an id an oracle: the shape of the refusal
    // would report whether somebody, somewhere, has that comparison.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    const missing = await refusal(w.svc.get(STRANGER, 'mcmp-nope'));
    const notMine = await refusal(w.svc.get(STRANGER, cmp.id));
    expect(missing).not.toBe('it went through');
    expect(missing).toBe(notMine);
  });

  it('withholds the progress until the invitation is accepted', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    await expect(w.svc.get(FRIEND, cmp.id)).resolves.toBeDefined();
    await expect(w.svc.progress(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await expect(w.svc.progress(FRIEND, cmp.id)).resolves.toBeDefined();
  });

  it('goes dormant when the friendship ends, and comes back intact when it resumes', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.mark(FRIEND, 'm-friend', [1, 2, 3]);

    w.unfriend(OWNER, FRIEND);

    await expect(w.svc.get(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await w.svc.list(FRIEND)).toEqual([]);
    // Exact arrays rather than `toContain`: returning MORE is what has to fail.
    const owned = await w.svc.get(OWNER, cmp.id);
    expect(owned.members.map((m) => m.user.id)).toEqual([OWNER]);
    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.map((p) => p.userId)).toEqual([OWNER]);

    // Nothing was deleted, so re-friending restores the comparison and the copy
    // each of them had already bound.
    w.refriend(OWNER, FRIEND);
    const back = await w.svc.get(FRIEND, cmp.id);
    expect(back.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(back.members.find((m) => m.user.id === FRIEND)?.mediaId).toBe(
      'm-friend',
    );
    const resumed = await w.svc.progress(OWNER, cmp.id);
    expect(resumed.progress.find((p) => p.userId === FRIEND)?.watched).toBe(3);
  });

  it('re-checks live circle membership the same way', async () => {
    const w = build(twoFriends({ circles: { 'c-1': [OWNER, FRIEND] } }));
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    w.circles.set('c-1', [OWNER]);

    await expect(w.svc.get(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const owned = await w.svc.get(OWNER, cmp.id);
    expect(owned.members.map((m) => m.user.id)).toEqual([OWNER]);
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('stops a blocked pair seeing each other in a circle they both remain in', async () => {
    const w = build(
      twoFriends({
        circles: { 'c-1': [OWNER, FRIEND, THIRD] },
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
          [THIRD]: { 'm-third': {} },
        },
      }),
    );
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { mediaId: 'm-third' } as never);

    // A block severs the friendship but correctly leaves the shared circle
    // intact, so BOTH stay live — which is why the per-viewer filter has to
    // exist on top of liveness.
    w.block(OWNER, FRIEND);

    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([OWNER, THIRD].sort());
    expect(
      (await w.svc.progress(FRIEND, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([FRIEND, THIRD].sort());
    expect(
      (await w.svc.get(OWNER, cmp.id)).members.map((m) => m.user.id).sort(),
    ).toEqual([OWNER, THIRD].sort());
    // The block is between the two of THEM; a bystander still sees both.
    expect(
      (await w.svc.progress(THIRD, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND, THIRD].sort());
    expect((await w.svc.list(FRIEND)).map((c) => c.id)).toEqual([cmp.id]);
  });

  it('stops a blocked pair who are both merely friends OF the owner', async () => {
    // Liveness in a friend-scope comparison is judged against the OWNER's
    // friendships, so a block between two non-owners leaves both edges to the
    // owner untouched and both members live.
    const w = build(
      twoFriends({
        friends: [
          [OWNER, FRIEND, 'accepted'],
          [OWNER, THIRD, 'accepted'],
        ],
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
          [THIRD]: { 'm-third': {} },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    await w.svc.accept(THIRD, cmp.id, { mediaId: 'm-third' } as never);

    w.block(FRIEND, THIRD);

    expect(
      (await w.svc.progress(FRIEND, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND].sort());
    expect(
      (await w.svc.progress(THIRD, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([OWNER, THIRD].sort());
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND, THIRD].sort());
  });

  it('shows a viewer only themselves when the block list cannot be read', async () => {
    // A degraded view is recoverable, a leaked one is not.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    expect(
      (await w.svc.get(OWNER, cmp.id)).members.map((m) => m.user.id).sort(),
    ).toEqual([OWNER, FRIEND].sort());

    w.breakBlocks();

    expect(
      (await w.svc.get(OWNER, cmp.id)).members.map((m) => m.user.id),
    ).toEqual([OWNER]);
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('takes the title identity off the creator own row, and no request can move it', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(cmp.provider).toBe(TITLE.provider);
    expect(cmp.externalId).toBe(TITLE.externalId);
    expect(cmp.mediaKind).toBe('anime');

    // The title moving is the control: without it this passes for a request that
    // reached nothing at all.
    const after = await w.svc.update(OWNER, cmp.id, {
      title: 'Frieren: Beyond Journey’s End',
      mediaKind: 'book',
      provider: 'openlibrary',
      externalId: 'zzz',
    } as never);
    expect(after.title).toBe('Frieren: Beyond Journey’s End');
    expect(after.provider).toBe(TITLE.provider);
    expect(after.externalId).toBe(TITLE.externalId);
    expect(after.mediaKind).toBe('anime');
  });

  it('snapshots the stored provider art, never a member custom cover', async () => {
    // A custom cover is a `library_item` the member owns, resolved into
    // `imageUrl` at the WIRE layer — so snapshotting a resolved row would
    // publish one person's private library asset to everybody here.
    const w = build(
      twoFriends({
        media: {
          [OWNER]: {
            'm-owner': {
              coverItemId: 'lib-private-1',
              imageUrl: 'https://art.example/provider.jpg',
            },
          },
          [FRIEND]: { 'm-friend': {} },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(cmp.imageUrl).toBe('https://art.example/provider.jpg');
    expect(JSON.stringify(cmp)).not.toContain('lib-private-1');
  });

  it('clears the shared art on an explicit null and leaves it alone when absent', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(cmp.imageUrl).toBe('https://art.example/frieren.jpg');

    const untouched = await w.svc.update(OWNER, cmp.id, {
      title: 'Frieren',
    } as never);
    expect(untouched.imageUrl).toBe('https://art.example/frieren.jpg');

    const cleared = await w.svc.update(OWNER, cmp.id, {
      imageUrl: null,
    } as never);
    expect(cleared.imageUrl).toBeUndefined();
  });

  it('refuses shared art that is not an https link', async () => {
    // A second door onto a url every member's client puts in an href/src: the
    // snapshot taken at creation came through the playlist's https-only write
    // choke, a steward's correction does not.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(
      w.svc.update(OWNER, cmp.id, {
        imageUrl: 'javascript:alert(1)',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(w.comparisons.get(cmp.id)?.imageUrl).toBe(
      'https://art.example/frieren.jpg',
    );
  });

  it('refuses a blank title rather than storing a comparison with no name', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(
      w.svc.update(OWNER, cmp.id, { title: '   ' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fills in mediaId on the viewer own row only, and hasBound on everybody', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    const asOwner = await w.svc.get(OWNER, cmp.id);
    expect(asOwner.members.find((m) => m.user.id === OWNER)?.mediaId).toBe(
      'm-owner',
    );
    // Another member's media id addresses a record in their private playlist.
    expect(
      asOwner.members.find((m) => m.user.id === FRIEND)?.mediaId,
    ).toBeUndefined();
    expect(asOwner.members.find((m) => m.user.id === FRIEND)?.hasBound).toBe(
      true,
    );

    const asFriend = await w.svc.get(FRIEND, cmp.id);
    expect(asFriend.members.find((m) => m.user.id === FRIEND)?.mediaId).toBe(
      'm-friend',
    );
    expect(
      asFriend.members.find((m) => m.user.id === OWNER)?.mediaId,
    ).toBeUndefined();
  });

  it('reports a member who has not bound a copy as unbound rather than silent', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const seen = await w.svc.get(OWNER, cmp.id);
    const them = seen.members.find((m) => m.user.id === FRIEND);
    expect(them?.hasBound).toBe(false);
    expect(them?.status).toBe('pending');
  });

  it('tells you your own binding is gone once you untrack the copy', async () => {
    // The dangle: the membership row keeps its pointer and adding the title back
    // mints a new id, so a stored column that outlives the copy would report a
    // binding as fine while it names nothing, hiding the one repair only its
    // owner can make.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.untrack(OWNER, 'm-owner');

    const mine = (await w.svc.get(OWNER, cmp.id)).members.find(
      (m) => m.user.id === OWNER,
    );
    expect(mine?.hasBound).toBe(false);
    expect(mine?.mediaId).toBeUndefined();
    // Nothing repaired the row behind their back; re-binding is still the fix.
    expect(w.members.get(memberKey(cmp.id, OWNER))?.media).toBe('m-owner');
  });

  it('leaves everybody else reading from the stored pointer', async () => {
    // Resolving every member's binding would cost a point read per member on
    // every read including `list`, for a distinction nobody but its owner can
    // act on. So a companion whose copy is gone still reads as bound.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.untrack(FRIEND, 'm-friend');

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(
      seen.comparison.members.find((m) => m.user.id === FRIEND)?.hasBound,
    ).toBe(true);
    expect(seen.progress.find((p) => p.userId === FRIEND)).toEqual({
      userId: FRIEND,
      watched: 0,
    });
  });

  it('keeps saying you are bound when the playlist read fails', async () => {
    // Fails OPEN, unlike the progress read beside it: `false` is a positive claim
    // that a copy is not on somebody's playlist, and a database that could not
    // answer is no evidence for it.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    w.trackedRepo.byId.mockRejectedValueOnce(
      new Error('surreal is having a moment'),
    );

    const mine = (await w.svc.get(OWNER, cmp.id)).members.find(
      (m) => m.user.id === OWNER,
    );
    expect(mine?.hasBound).toBe(true);
    expect(mine?.mediaId).toBe('m-owner');
  });

  it('keeps refreshing, deleting and inviting with the steward', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    await expect(
      w.svc.update(FRIEND, cmp.id, { title: 'Theirs now' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.svc.remove(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      w.svc.invite(FRIEND, cmp.id, { userIds: [THIRD] } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('hands a circle comparison to the earliest-joined member left when its owner leaves the circle', async () => {
    const w = build(
      twoFriends({
        circles: { 'c-1': [OWNER, FRIEND, THIRD] },
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
          [THIRD]: { 'm-third': {} },
        },
      }),
    );
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(THIRD, cmp.id, { mediaId: 'm-third' } as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.stamp(cmp.id, THIRD, '2026-08-02T00:00:00Z');
    w.stamp(cmp.id, FRIEND, '2026-08-03T00:00:00Z');

    w.circles.set('c-1', [FRIEND, THIRD]);

    await expect(
      w.svc.update(FRIEND, cmp.id, { title: 'Nope' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const renamed = await w.svc.update(THIRD, cmp.id, {
      title: 'Ours now',
    } as never);
    expect(renamed.title).toBe('Ours now');
  });

  it('gives stewardship back when the person who started it returns', async () => {
    const w = build(
      twoFriends({
        circles: { 'c-1': [OWNER, FRIEND] },
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
        },
      }),
    );
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    w.circles.set('c-1', [FRIEND]);
    await expect(
      w.svc.update(FRIEND, cmp.id, { title: 'Mine for now' } as never),
    ).resolves.toBeDefined();

    w.circles.set('c-1', [OWNER, FRIEND]);
    await expect(
      w.svc.update(FRIEND, cmp.id, { title: 'Still mine?' } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      w.svc.update(OWNER, cmp.id, { title: 'Back to me' } as never),
    ).resolves.toBeDefined();
  });

  it('never lets the payload reveal that a blocked person is still here running it', async () => {
    const w = build(
      twoFriends({
        circles: { 'c-1': [OWNER, FRIEND, THIRD] },
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
          [THIRD]: { 'm-third': {} },
        },
      }),
    );
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await w.svc.accept(THIRD, cmp.id, { mediaId: 'm-third' } as never);

    w.block(OWNER, FRIEND);

    const seen = await w.svc.get(FRIEND, cmp.id);
    // The CREATOR always ships: constant whoever is asking, so it supports no
    // inference about who is currently present.
    expect(seen.owner).toBe(OWNER);
    expect(seen.members.map((m) => m.user.id).sort()).toEqual(
      [FRIEND, THIRD].sort(),
    );
    // No `role: 'owner'` anywhere, so its absence cannot be read as "the steward
    // is live, accepted and hidden from me" — which could only mean a block. An
    // unblocked non-steward seeing the same absence is the control.
    expect(seen.members.find((m) => m.role === 'owner')).toBeUndefined();
    const unblocked = await w.svc.get(THIRD, cmp.id);
    expect(unblocked.members.find((m) => m.role === 'owner')).toBeUndefined();
    expect(
      (await w.svc.get(OWNER, cmp.id)).members.find((m) => m.role === 'owner')
        ?.user.id,
    ).toBe(OWNER);
  });

  it('never offers an affordance the server would refuse', async () => {
    const w = build(
      twoFriends({
        circles: { 'c-1': [OWNER, FRIEND] },
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
        },
      }),
    );
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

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
          .update(uid, cmp.id, { title: 'Probe' } as never)
          .then(() => true)
          .catch(() => false);
        expect(flagged).toBe(allowed);
      }
    }
  });

  it('sends the person who started it to delete rather than leave, and lets everybody else go', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    await expect(w.svc.leave(OWNER, cmp.id)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(w.svc.leave(FRIEND, cmp.id)).resolves.toBeUndefined();
    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
  });

  it('takes the member rows with the comparison when the steward deletes it', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    await w.svc.remove(OWNER, cmp.id);
    expect(w.comparisons.get(cmp.id)).toBeUndefined();
    expect(
      [...w.members.values()].filter((m) => m.comparison === cmp.id),
    ).toEqual([]);
  });

  it('adds only people already in the audience, and says nothing about the rest', async () => {
    const w = build(
      twoFriends({
        friends: [
          [OWNER, FRIEND, 'accepted'],
          [OWNER, THIRD, 'accepted'],
        ],
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const after = await w.svc.invite(OWNER, cmp.id, {
      userIds: [THIRD, STRANGER],
    } as never);

    expect(after.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND, THIRD].sort(),
    );
    // Silence, because a per-id error would answer "does this account exist" for
    // anybody who wanted to ask.
    expect(w.members.get(memberKey(cmp.id, STRANGER))).toBeUndefined();
  });

  it('does not invite the same person twice', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.stamp(cmp.id, FRIEND, JOINED_LONG_AGO);

    await w.svc.invite(OWNER, cmp.id, { userIds: [FRIEND] } as never);

    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('accepted');
    expect(row?.joinedAt).toBe(JOINED_LONG_AGO);
  });

  it('skips a blocked id on invite, in the same silence as any other that does not qualify', async () => {
    const w = build(
      twoFriends({
        friends: [
          [OWNER, FRIEND, 'accepted'],
          [OWNER, THIRD, 'accepted'],
        ],
        blocks: [[OWNER, THIRD]],
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const after = await w.svc.invite(OWNER, cmp.id, {
      userIds: [THIRD],
    } as never);

    expect(after.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(w.members.get(memberKey(cmp.id, THIRD))).toBeUndefined();
  });

  it('writes the invited kind onto the pending row, so the invitation says what it offers', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('watcher');
    expect(cmp.members.find((m) => m.user.id === FRIEND)?.kind).toBe('watcher');
  });

  it('treats an absent inviteAs as participant, on create and on invite alike', async () => {
    const w = build(
      twoFriends({
        friends: [
          [OWNER, FRIEND, 'accepted'],
          [OWNER, THIRD, 'accepted'],
        ],
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('participant');
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    expect(w.members.get(memberKey(cmp.id, THIRD))?.kind).toBe('participant');
  });

  it('keeps the creator a participant even when everybody else is invited to watch', async () => {
    // Otherwise a comparison could exist with nobody having agreed to be seen.
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    expect(w.members.get(memberKey(cmp.id, OWNER))?.kind).toBe('participant');
    expect(w.members.get(memberKey(cmp.id, OWNER))?.media).toBe('m-owner');
  });

  it('lets somebody invited to participate join by sending their copy', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('accepted');
    expect(row?.kind).toBe('participant');
    expect(row?.media).toBe('m-friend');
  });

  it('refuses an empty accept from somebody invited to participate, and changes nothing', async () => {
    // The arrangement the inviter offered does not change because a field was
    // missing.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await expect(
      w.svc.accept(FRIEND, cmp.id, {} as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('pending');
    expect(row?.kind).toBe('participant');
  });

  it('lets somebody invited to watch join with nothing bound', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.status).toBe('accepted');
    expect(row?.kind).toBe('watcher');
    expect(row?.media).toBeUndefined();
  });

  it('turns somebody invited to watch into a participant when they send a copy', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.kind).toBe('participant');
    expect(row?.media).toBe('m-friend');
  });

  it('leaves a watcher invitation offering the watcher door after a bind is turned down', async () => {
    // The kind on a PENDING row says what was offered until the person answers.
    // Binding never touches `status`, so letting it write `kind: 'participant'`
    // would close the door they were offered — and put their position in front of
    // people — through a step they took before deciding anything.
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );

    await expect(
      w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    expect(row?.kind).toBe('watcher');
    expect(row?.status).toBe('pending');
    expect(row?.media).toBeUndefined();

    // The door that was offered still opens, which is what the refusal keeps.
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    const answered = w.members.get(memberKey(cmp.id, FRIEND));
    expect(answered?.kind).toBe('watcher');
    expect(answered?.status).toBe('accepted');
  });

  it('turns down a bind on an invitation to participate too, and names the step that settles it', async () => {
    // One rule for every unanswered invitation, not one per kind. Binding cannot
    // accept anybody, so a pending bind that "worked" would leave this person
    // invited, absent from the progress list, and believing otherwise.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    const message = await refusal(
      w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend' } as never),
    );
    expect(message).toBe(
      'Accept the invitation first — your copy can come with it.',
    );
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.media).toBeUndefined();

    // That door does take the copy, so the refusal is directions, not a wall.
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const answered = w.members.get(memberKey(cmp.id, FRIEND));
    expect(answered?.status).toBe('accepted');
    expect(answered?.media).toBe('m-friend');
  });

  it('lets a watcher who already accepted become a participant later', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    await w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('participant');
  });

  it('refuses to let a participant stop showing their progress while carrying on reading', async () => {
    // The one direction that does not move: the honest exit is to leave.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    const message = await refusal(w.svc.accept(FRIEND, cmp.id, {} as never));
    expect(message).toMatch(/leave/i);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('participant');
  });

  it('lets a watcher who taps accept twice settle, writing nothing the second time', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    w.stamp(cmp.id, FRIEND, JOINED_LONG_AGO);
    w.pushes.length = 0;

    await expect(
      w.svc.accept(FRIEND, cmp.id, {} as never),
    ).resolves.toBeDefined();
    await settle();

    expect(w.members.get(memberKey(cmp.id, FRIEND))?.kind).toBe('watcher');
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.joinedAt).toBe(
      JOINED_LONG_AGO,
    );
    expect(w.pushes).toEqual([]);
  });

  it('treats an accept from somebody already in as a rebind, not a second joining', async () => {
    const w = build(
      twoFriends({
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {}, 'm-friend-2': {} },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.stamp(cmp.id, FRIEND, JOINED_LONG_AGO);
    w.pushes.length = 0;

    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend-2' } as never);
    await settle();

    expect(w.members.get(memberKey(cmp.id, FRIEND))?.media).toBe('m-friend-2');
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.joinedAt).toBe(
      JOINED_LONG_AGO,
    );
    expect(w.pushes).toEqual([]);
  });

  it('counts the LENGTH of the marked set, not its largest entry', async () => {
    // People skip and people rewatch, so a largest-entry count would claim every
    // episode below it had been watched.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    w.mark(OWNER, 'm-owner', [1, 2, 3, 4, 11]);

    const mine = (await w.svc.progress(OWNER, cmp.id)).progress.find(
      (p) => p.userId === OWNER,
    );
    expect(mine?.watched).toBe(5);
    expect(mine?.furthest).toBe(11);
  });

  it('leaves furthest ABSENT when nothing is marked, and reports 0 when episode 0 is', async () => {
    // 0 is a real episode number in some numbering, so "furthest: 0" must be
    // distinguishable from having marked nothing. That is why absent is used for
    // the empty case rather than a default.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    const nothing = (await w.svc.progress(OWNER, cmp.id)).progress[0];
    expect(nothing.watched).toBe(0);
    expect(nothing.furthest).toBeUndefined();

    w.mark(OWNER, 'm-owner', [0]);
    const prologue = (await w.svc.progress(OWNER, cmp.id)).progress[0];
    expect(prologue.watched).toBe(1);
    expect(prologue.furthest).toBe(0);
  });

  it('keeps a participant who has bound a copy and marked nothing, rather than dropping them', async () => {
    // Absence is never a low score — leaving them out would read as having left.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.mark(OWNER, 'm-owner', [1, 2]);

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.map((p) => p.userId).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(seen.progress.find((p) => p.userId === FRIEND)?.watched).toBe(0);
  });

  it('leaves a watcher out of the progress entirely, and keeps them in the members', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);

    const seen = await w.svc.progress(OWNER, cmp.id);
    // Their absence is what they accepted, not a gap to explain.
    expect(seen.progress.map((p) => p.userId)).toEqual([OWNER]);
    // But anybody whose progress is in this is owed the knowledge of who
    // receives it, so the watcher stays on the member list with their real kind.
    expect(seen.comparison.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(
      seen.comparison.members.find((m) => m.user.id === FRIEND)?.kind,
    ).toBe('watcher');
  });

  it('keeps a watching row out of the progress even if it somehow carries a copy', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    // Straight onto the stored row, bypassing the writes that would have upgraded
    // the kind alongside it.
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    w.members.set(memberKey(cmp.id, FRIEND), { ...row!, media: 'm-friend' });

    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('keeps an unanswered invitation out of the progress even though it carries a copy', async () => {
    // The accepted filter, isolated: every neighbouring clause passes by
    // construction, so only the status can leave this member out.
    //
    // No write in this service produces such a row — the guard on `bind` closed
    // that route — so the row goes straight into the store. The filter is the
    // last thing between a stored inconsistency and somebody's position going in
    // front of people who never asked for it.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND))!;
    expect(row.status).toBe('pending');
    expect(row.kind).toBe('participant');
    w.members.set(memberKey(cmp.id, FRIEND), { ...row, media: 'm-friend' });

    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('reads a row stored without a kind as a participant', async () => {
    // ABSENT MEANS PARTICIPANT, and `kind === 'participant'` is FALSE for such a
    // row, so a list filtered that way silently loses the very people it exists
    // to show.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND))!;
    delete (row as { kind?: unknown }).kind;
    w.members.set(memberKey(cmp.id, FRIEND), row);

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.map((p) => p.userId).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(
      seen.comparison.members.find((m) => m.user.id === FRIEND)?.kind,
    ).toBe('participant');
  });

  it('leaves a participant who has bound nothing out of the progress', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    // Accepted-as-a-participant is impossible without a copy, so this is the
    // pending case: invited, not yet answered.
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('leaves an ACCEPTED participant with no copy out too, with every neighbouring clause satisfied', async () => {
    // The binding clause on its own. The test above reaches the same answer
    // through `status`, so the suite stays green with `m.media` deleted from the
    // filter; here every other clause is arranged to PASS, so the pointer is the
    // only thing left that can exclude the row.
    //
    // Accepted-with-no-copy is not reachable through this service — `bind` and
    // `acceptWithMedia` each write `media` and `kind` in one statement, and
    // accepting without a copy is the WATCHER door — so the row goes straight
    // into the store.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND))!;
    delete (row as { media?: string }).media;
    w.members.set(memberKey(cmp.id, FRIEND), row);
    // Asserted, not assumed: a test that passed because one of THESE excluded the
    // row would be pinning a clause it does not name.
    expect(row.status).toBe('accepted');
    expect(row.kind).toBe('participant');

    const seen = await w.svc.progress(OWNER, cmp.id);
    // The members list filters on the visible set alone, so FRIEND appearing here
    // proves `ctx.visible.has(m.user)` is not what dropped them.
    expect(seen.comparison.members.map((m) => m.user.id).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
    expect(
      seen.comparison.members.find((m) => m.user.id === FRIEND)?.kind,
    ).toBe('participant');
    expect(seen.progress.map((p) => p.userId)).toEqual([OWNER]);
  });

  it('takes each member own total, and never reconciles a disagreement', async () => {
    // Each row snapshotted the catalog when it was added, so a season announced
    // since moves only the newer one: one run seen at two moments, not an error.
    const w = build(
      twoFriends({
        media: {
          [OWNER]: { 'm-owner': { meta: { episodes: 28 } } },
          [FRIEND]: { 'm-friend': { meta: { episodes: 40 } } },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.find((p) => p.userId === OWNER)?.total).toBe(28);
    expect(seen.progress.find((p) => p.userId === FRIEND)?.total).toBe(40);
  });

  it('omits total when the catalog never said, and never reads absent as zero', async () => {
    const w = build(
      twoFriends({
        media: {
          [OWNER]: { 'm-owner': { meta: {} } },
          [FRIEND]: { 'm-friend': {} },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress[0].total,
    ).toBeUndefined();
  });

  it('carries completedAt from their own row, and absent means not finished', async () => {
    const w = build(
      twoFriends({
        media: {
          [OWNER]: { 'm-owner': { completedAt: '2026-08-01T10:00:00.000Z' } },
          [FRIEND]: { 'm-friend': {} },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.find((p) => p.userId === OWNER)?.completedAt).toBe(
      '2026-08-01T10:00:00.000Z',
    );
    expect(
      seen.progress.find((p) => p.userId === FRIEND)?.completedAt,
    ).toBeUndefined();
  });

  it('fills lastWatchedDay from the capture table, and leaves it absent when there is none', async () => {
    const w = build(
      twoFriends({ lastDays: { [`${OWNER}~m-owner`]: '2026-08-09' } }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.find((p) => p.userId === OWNER)?.lastWatchedDay).toBe(
      '2026-08-09',
    );
    // ABSENT is "no capture rows" — marked before the capture table existed, or
    // through a path that did not write it — never "never watched".
    expect(
      seen.progress.find((p) => p.userId === FRIEND)?.lastWatchedDay,
    ).toBeUndefined();
  });

  it('orders the progress by joinedAt and NEVER by position', async () => {
    // The most rankable shape the comparison family has: the subject is identical
    // by construction, so the leaderboard writes itself unless it is refused.
    // Both directions, because one arrangement of the numbers proves nothing.
    const w = build(
      twoFriends({
        friends: [
          [OWNER, FRIEND, 'accepted'],
          [OWNER, THIRD, 'accepted'],
        ],
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
          [THIRD]: { 'm-third': {} },
        },
      }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await w.svc.invite(OWNER, cmp.id, { userIds: [THIRD] } as never);
    await w.svc.accept(THIRD, cmp.id, { mediaId: 'm-third' } as never);
    w.stamp(cmp.id, OWNER, '2026-08-01T00:00:00Z');
    w.stamp(cmp.id, FRIEND, '2026-08-02T00:00:00Z');
    w.stamp(cmp.id, THIRD, '2026-08-03T00:00:00Z');

    w.mark(OWNER, 'm-owner', [1]);
    w.mark(FRIEND, 'm-friend', [1, 2, 3, 4, 5, 6, 7, 8]);
    w.mark(THIRD, 'm-third', [1, 2, 3]);
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER, FRIEND, THIRD]);

    w.mark(OWNER, 'm-owner', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    w.mark(FRIEND, 'm-friend', [1]);
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER, FRIEND, THIRD]);
  });

  it('breaks a joinedAt tie by user id, and members by display name — so the two must be joined on userId', async () => {
    // `members` breaks ties by display NAME and `progress` by USER ID, so two
    // people who joined in the same instant sit in OPPOSITE orders in arrays of
    // identical length — and an index zip prints one person's name over another
    // person's position.
    const w = build(
      twoFriends({ names: { [OWNER]: 'Zoe', [FRIEND]: 'Adam' } }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const sameInstant = '2026-08-01T00:00:00Z';
    w.stamp(cmp.id, OWNER, sameInstant);
    w.stamp(cmp.id, FRIEND, sameInstant);

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.comparison.members.map((m) => m.user.id)).toEqual([
      FRIEND, // 'Adam'
      OWNER, // 'Zoe'
    ]);
    expect(seen.progress.map((p) => p.userId)).toEqual([
      FRIEND, // 'u-friend' < 'u-owner'
      OWNER,
    ]);
    // Equal length, opposite meaning at index 0 for the names — which is the
    // whole reason the contract says join on `userId`.
    expect(seen.progress).toHaveLength(seen.comparison.members.length);
  });

  it('keeps a participant whose copy was untracked, with nothing to show', async () => {
    // Untracking and re-adding mints a NEW row id, so a binding can genuinely
    // dangle. Dropping them would read as having left — the one thing absence
    // must never mean here.
    const w = build(
      twoFriends({ lastDays: { [`${FRIEND}~m-friend`]: '2026-08-09' } }),
    );
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.mark(FRIEND, 'm-friend', [1, 2, 3]);

    w.untrack(FRIEND, 'm-friend');

    const seen = await w.svc.progress(OWNER, cmp.id);
    const them = seen.progress.find((p) => p.userId === FRIEND);
    expect(them).toBeDefined();
    expect(them?.watched).toBe(0);
    expect(them?.furthest).toBeUndefined();
    expect(them?.total).toBeUndefined();
    // Capture rows are keyed by the media id, so any that survive a dangle
    // describe a record its owner no longer has.
    expect(them?.lastWatchedDay).toBeUndefined();
  });

  it('reports a member with nothing to show rather than failing the whole read when their row cannot be read', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.mark(OWNER, 'm-owner', [1, 2]);
    w.trackedRepo.byId.mockImplementationOnce(async () => {
      throw new Error('surreal is having a moment');
    });

    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.map((p) => p.userId).sort()).toEqual(
      [OWNER, FRIEND].sort(),
    );
  });

  it('tells the invitee under the comparisons category, and the steward when they join', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    expect(w.pushes).toHaveLength(1);
    expect(w.pushes[0].ids).toEqual([FRIEND]);
    expect(w.pushes[0].category).toBe('comparisons');
    expect(w.pushes[0].payload.title).toContain('Frieren');

    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();
    expect(w.pushes).toHaveLength(2);
    expect(w.pushes[1].ids).toEqual([OWNER]);
    expect(w.pushes[1].category).toBe('comparisons');
  });

  it('does not ask somebody invited to watch to go and bind a copy', async () => {
    const w = build(twoFriends());
    await w.svc.create(OWNER, friendReq({ inviteAs: 'watcher' }) as never);
    await settle();
    expect(w.pushes[0].payload.body).toBe(
      'Nothing of yours to share — you would just be seeing how it goes.',
    );

    // The control: the same invitation at the other kind does ask.
    const p = build(twoFriends());
    await p.svc.create(OWNER, friendReq() as never);
    await settle();
    expect(p.pushes[0].payload.body).toMatch(/share where you are up to/i);
  });

  it('does not promise the steward somebody to follow when a watcher joins', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ inviteAs: 'watcher' }) as never,
    );
    w.pushes.length = 0;
    await w.svc.accept(FRIEND, cmp.id, {} as never);
    await settle();
    expect(w.pushes[0].payload.body).toBe('They are following along now.');
  });

  it('sends the id under `mediaComparison`, the one kind that resolves it against this table', async () => {
    // **The kind and the id are ONE assertion, and a future edit must not split
    // them.** `PushNotificationData.kind` carries a tap contract per value:
    // `comparison` resolves `entityId` against `tracker_comparison`
    // (`/social/compare/<id>`), `mediaComparison` against THIS table
    // (`/social/watch/<id>`). An id sent under `comparison` would satisfy "an
    // entityId travelled" while pointing every tap at the wrong rows, and a miss
    // there looks exactly like a comparison that was deleted.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    expect(w.pushes[0].payload.data.kind).toBe('mediaComparison');
    expect(w.pushes[0].payload.data.entityId).toBe(cmp.id);
    // `collapseKey` carries the id too, but it is a de-duplication key and never
    // a route. Namespaced, so it cannot collide with a tracker comparison's.
    expect(w.pushes[0].payload.data.collapseKey).toBe(
      `media-comparison-invite-${cmp.id}`,
    );
  });

  it('sends the same pair when somebody joins, not just when they are invited', async () => {
    // The join push is a second publisher of the same tap contract: without the
    // kind, "Sam is following along now" lands on `/social`, the people-only tab,
    // where watching-together is not surfaced at all.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    w.pushes.length = 0;
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();
    expect(w.pushes[0].payload.data.kind).toBe('mediaComparison');
    expect(w.pushes[0].payload.data.entityId).toBe(cmp.id);
    expect(w.pushes[0].payload.data.collapseKey).toBe(
      `media-comparison-joined-${cmp.id}-${FRIEND}`,
    );
  });

  it('survives the chat narrowing with the id intact and the actor gone', async () => {
    // **The half neither side can check alone.** The chat wire is an allowlist
    // COPY built by the real `toChatNudgeData`, so the id this service sends is
    // only useful if it survives that narrowing — and the Discord renderer's
    // guard is `entityId ? route : fallback`. The bot's own suite proves
    // `nudgePath('mediaComparison', id)` → `/social/watch/:id`; this pins that
    // the bot is HANDED the kind and the id it needs to get there.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    const narrowed = toChatNudgeData(w.pushes[0].payload.data as never);
    expect(narrowed.kind).toBe('mediaComparison');
    expect(narrowed.entityId).toBe(cmp.id);
    // An index signature because the fields below are ones `ChatNudgeData` does
    // not declare: the type says they cannot be here, and only an assertion
    // survives a payload built with `as never`.
    const bag = narrowed as unknown as Record<string, unknown>;

    // Asserted over the SERIALISED bytes and against every id in play, because
    // "no actorId key" would pass while the value rode along inside another
    // field.
    const wire = JSON.stringify(narrowed);
    for (const id of [OWNER, FRIEND, THIRD, WATCHER]) {
      expect(wire).not.toContain(id);
    }
    expect(bag.actorId).toBeUndefined();
    expect(bag.collapseKey).toBeUndefined();
    expect(narrowed.collapseTag).toEqual(expect.any(String));
  });

  it('keeps a Pendi user id off the wire on the JOIN push, where the key contains one', async () => {
    // The invite key names only the comparison; the JOIN key interpolates the
    // joiner's user id, so this is the publisher a verbatim `collapseKey` would
    // leak from, and the one the digest exists for.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    w.pushes.length = 0;
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();
    expect(w.pushes[0].payload.data.collapseKey).toContain(FRIEND);
    const narrowed = toChatNudgeData(w.pushes[0].payload.data as never);
    expect(JSON.stringify(narrowed)).not.toContain(FRIEND);
    expect(narrowed.entityId).toBe(cmp.id);
  });

  it('refuses to start with somebody you blocked, even if the friendship survived', async () => {
    // `ModerationService.block` swallows a failed sever, so a surviving edge must
    // not become a way to start a shared arrangement with somebody you blocked.
    const w = build(twoFriends({ blocks: [[OWNER, FRIEND]] }));
    await expect(
      w.svc.create(OWNER, friendReq() as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await settle();
    expect(w.pushes).toHaveLength(0);
  });

  it('leaves a blocked circle-mate out of the arrangement entirely, not just out of the push', async () => {
    // Suppressing the push alone would still land the invitation ROW, leaving a
    // blocked person with a pending arrangement about the blocker's progress.
    const w = build(
      twoFriends({
        circles: { 'c-1': [OWNER, FRIEND, THIRD] },
        blocks: [[OWNER, FRIEND]],
        media: {
          [OWNER]: { 'm-owner': {} },
          [FRIEND]: { 'm-friend': {} },
          [THIRD]: { 'm-third': {} },
        },
      }),
    );
    const cmp = await w.svc.create(
      OWNER,
      friendReq({ scope: 'circle', audienceId: 'c-1' }) as never,
    );
    await settle();

    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
    expect(w.members.get(memberKey(cmp.id, THIRD))?.status).toBe('pending');
    expect(w.pushes.flatMap((p) => p.ids)).toEqual([THIRD]);
  });
});

/**
 * `media-comparison-fanout.spec.ts` proves the fan-out decides its audience
 * correctly; this proves the service ASKS it to. Only the second failure is
 * silent — a write path that never calls it leaves a correct fan-out unused, and
 * no test of the fan-out alone would notice.
 *
 * The actor is dropped from every one of these: their own client is holding the
 * HTTP response and already knows what it did.
 */
describe('MediaComparisonsService — the live cue on each write', () => {
  const idsFor = (emits: Array<{ ids: string[]; type: string }>): string[] =>
    [...new Set(emits.flatMap((e) => e.ids))].sort();

  it('announces a comparison being started, to the person invited', async () => {
    const w = build(twoFriends());
    await w.svc.create(OWNER, friendReq() as never);
    await settle();
    // The pending invitee hears it, because the invitation IS the news.
    expect(idsFor(w.emits)).toEqual([FRIEND]);
    expect(w.emits.every((e) => e.type === 'media.comparison.changed')).toBe(
      true,
    );
  });

  it('announces an accept, a rebind, and a leave', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();

    w.emits.length = 0;
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    expect(idsFor(w.emits)).toEqual([OWNER]);

    w.emits.length = 0;
    await w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    expect(idsFor(w.emits)).toEqual([OWNER]);

    // Leaving reaches the leaver too: their devices have to drop a comparison
    // they are no longer a member of, and the ordinary path can no longer find
    // them in the membership rows.
    w.emits.length = 0;
    await w.svc.leave(FRIEND, cmp.id);
    expect(idsFor(w.emits)).toEqual([FRIEND, OWNER].sort());
  });

  it('announces a deletion to people whose rows it just deleted', async () => {
    // The ORDER is the test: the audience is resolved before the member rows go,
    // because afterwards there is nobody left to work out who needed telling.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();

    w.emits.length = 0;
    await w.svc.remove(OWNER, cmp.id);
    expect(idsFor(w.emits)).toEqual([FRIEND]);
    expect(w.emits[0]?.type).toBe('media.comparison.changed');
    // The rows really are gone, so the cue could only have come from an audience
    // captured first.
    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
  });

  it('tells nobody about a display edit that changed nothing', async () => {
    // `update` returns early on an empty patch, and a cue with nothing behind it
    // costs every member a refetch.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();

    w.emits.length = 0;
    await w.svc.update(OWNER, cmp.id, {} as never);
    expect(w.emits).toEqual([]);

    // The control: without it, the silence above is satisfied by a fan-out that
    // is never called at all.
    await w.svc.update(OWNER, cmp.id, { title: 'Frieren' } as never);
    expect(idsFor(w.emits)).toEqual([FRIEND]);
  });

  it('leaves an ex-friend out of the cue, exactly as it leaves them out of the read', async () => {
    // The service reads `liveIds`/`visibleIds` THROUGH the fan-out, so somebody a
    // read would not show is somebody a cue does not reach.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();

    w.friends.clear();
    w.emits.length = 0;
    await w.svc.update(OWNER, cmp.id, { title: 'Frieren' } as never);
    expect(w.emits.flatMap((e) => e.ids)).not.toContain(FRIEND);
  });
});
