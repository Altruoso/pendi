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
 * stubs that answer one question, because almost everything worth testing here
 * is about the SECOND read: a membership row says somebody accepted, and the
 * friendship row says whether that acceptance still means anything today.
 *
 * The consent helpers are the REAL ones — `liveMemberIds`, `visibleMemberIds`
 * and `stewardOf` are imported by the service from `comparison-audience.ts`, so
 * the rule under test here is the shipped one and not a re-implementation of it
 * in the harness. The two fail-CLOSED properties of those helpers are proved at
 * their own altitude in `comparison-audience.spec.ts`; what this file proves is
 * that the media service composes them, and where it composes them.
 */

const OWNER = 'u-owner';
const FRIEND = 'u-friend';
const THIRD = 'u-third';
const STRANGER = 'u-stranger';
/** Somebody invited to WATCH: they accept, show no progress of their own, and
 *  may still end up looking after the comparison. */
const WATCHER = 'u-watcher';

const pairKey = (a: string, b: string) => [a, b].sort().join('~');
const memberKey = (comparisonId: string, userId: string) =>
  `${comparisonId}~${userId}`;

/** Wait out the fire-and-forget `void this.push…` on the send paths. */
const settle = () => new Promise((r) => setImmediate(r));

/** A `joinedAt` planted on a stored row before an act that must not re-stamp
 *  it. Far enough back that a restamp is unmistakable. */
const JOINED_LONG_AGO = '2020-01-01T00:00:00.000Z';

/** The title everything in this file is about. One catalog entry, which is the
 *  whole structural difference from a tracker comparison: two members' rows are
 *  two rows for THIS, not two unrelated records that share a name. */
const TITLE = { provider: 'anilist', externalId: 'a-1' } as const;

/** A second, different catalog entry — for the gate that stops somebody binding
 *  their copy of something else entirely. */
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
  /** userId → display name, for the one property that needs name order and id
   *  order to DISAGREE. Defaults to the id. */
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
      // nulled field comes back ABSENT. Reproduced here, because "null clears
      // the shared art" is otherwise untestable.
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
    // does. Mirroring that is not decoration: without it a watcher who binds
    // stays `kind: 'watcher'` in the fake while carrying a copy, and every
    // kind-dependent assertion below would be testing the harness's invention
    // rather than the shipped upgrade.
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
    /** Accepting with nothing bound — a WATCHER joining. `kind` is deliberately
     *  untouched, exactly as the real statement leaves it: it was settled by the
     *  invitation, and this call is the person agreeing to that arrangement. */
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

  /** Every realtime frame that reached the socket, in order — the `type` kept
   *  alongside the ids because half of what these tests pin is that this feature
   *  never publishes `comparison.changed`, whose id addresses the other table. */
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
  // A REAL fan-out over the same fakes the reads use, not a stub. Its whole job
  // is deciding who may hear a thing, and it decides that with the same two
  // functions `loadForMember` filters a read with — so a stub here would let the
  // two drift and every consent test below would be pinning only half of it.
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
    /** Block after the fact, the way a real one lands: mid-comparison. */
    block: (a: string, b: string) => blockPairs.add(pairKey(a, b)),
    /** Make the block list unreadable, the way a database having a moment does.
     *  Every read that depends on it must fail CLOSED. */
    breakBlocks: () => {
      blocksBroken = true;
    },
    /** Mark episodes on somebody's own row — the ordinary watchlist act, from a
     *  surface with no comparison anywhere in it. */
    mark: (uid: string, mid: string, episodes: number[]) => {
      const row = media.get(`${uid}~${mid}`);
      if (row)
        media.set(`${uid}~${mid}`, { ...row, watchedEpisodes: episodes });
    },
    /** Untrack a title — which is what makes a binding DANGLE, because adding it
     *  back mints a new row id. */
    untrack: (uid: string, mid: string) => media.delete(`${uid}~${mid}`),
    /** Break a friendship without deleting a thing else — the whole point. */
    unfriend: (a: string, b: string) => friends.delete(pairKey(a, b)),
    refriend: (a: string, b: string) => friends.set(pairKey(a, b), 'accepted'),
    /** Pin a member row's `joinedAt`, so order assertions pin the write rather
     *  than racing the millisecond the test runs in. */
    stamp: (cid: string, uid: string, joinedAt: string) => {
      const row = members.get(memberKey(cid, uid));
      if (!row) throw new Error(`no member row for ${uid}`);
      members.set(memberKey(cid, uid), { ...row, joinedAt });
    },
  };
}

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
  mediaId: 'm-owner',
  ...over,
});

/** The seed almost every test starts from: two friends, each with their own
 *  copy of the same title. */
const twoFriends = (over: Seed = {}): Seed => ({
  friends: [[OWNER, FRIEND, 'accepted']],
  media: {
    [OWNER]: { 'm-owner': {} },
    [FRIEND]: { 'm-friend': {} },
  },
  ...over,
});

describe('MediaComparisonsService', () => {
  // ── Gate 1: you bind only your own copy, and only THIS title ───────────────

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
    // The gate with no tracker analogue. Two members' rows here are two rows for
    // the SAME catalog entry, so a member binding their copy of something else
    // would make one comparison about two different stories — and every other
    // member's position would then be answering a question nobody asked.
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
    // …and it is refused on the rebind door too, which is the one that decides
    // whose progress everybody sees.
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await expect(
      w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend-other' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.media).toBe('m-friend');
  });

  // ── Gate 2: scope decides what audienceId means ────────────────────────────

  it('refuses a friend comparison with somebody who has not accepted a friendship', async () => {
    const pending = build(
      twoFriends({ friends: [[OWNER, FRIEND, 'pending']] }),
    );
    await expect(
      pending.svc.create(OWNER, friendReq() as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const none = build(twoFriends({ friends: [] }));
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

  // ── Gate 2b: reading needs membership, progress needs acceptance ───────────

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
    // Different answers would make an id an oracle: ask for one, and the shape
    // of the refusal tells you whether somebody, somewhere, has that comparison.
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

    // A pending invitee may see WHAT they were invited to…
    await expect(w.svc.get(FRIEND, cmp.id)).resolves.toBeDefined();
    // …and nothing about where anybody has got to.
    await expect(w.svc.progress(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await expect(w.svc.progress(FRIEND, cmp.id)).resolves.toBeDefined();
  });

  // ── Gate 3: the relationship is the consent, re-checked every read ─────────

  it('goes dormant when the friendship ends, and comes back intact when it resumes', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.mark(FRIEND, 'm-friend', [1, 2, 3]);

    w.unfriend(OWNER, FRIEND);

    // The ex-friend loses the comparison entirely…
    await expect(w.svc.get(FRIEND, cmp.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await w.svc.list(FRIEND)).toEqual([]);
    // …and the owner keeps it but loses their position at once. Exact array,
    // not `toContain`: returning MORE is what has to fail.
    const owned = await w.svc.get(OWNER, cmp.id);
    expect(owned.members.map((m) => m.user.id)).toEqual([OWNER]);
    const seen = await w.svc.progress(OWNER, cmp.id);
    expect(seen.progress.map((p) => p.userId)).toEqual([OWNER]);

    // Nothing was deleted, so re-friending restores the comparison AND the copy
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

  // ── Gate 3b: a block stops the progress, not just the pushes ───────────────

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
    // intact, so BOTH stay live — which is exactly why the per-viewer filter
    // has to exist on top of liveness.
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
    // …but the block is between the two of THEM. A bystander still sees both.
    expect(
      (await w.svc.progress(THIRD, cmp.id)).progress
        .map((p) => p.userId)
        .sort(),
    ).toEqual([OWNER, FRIEND, THIRD].sort());
    // And neither of them loses the comparison itself.
    expect((await w.svc.list(FRIEND)).map((c) => c.id)).toEqual([cmp.id]);
  });

  it('stops a blocked pair who are both merely friends OF the owner', async () => {
    // Liveness in a friend-scope comparison is judged against the OWNER's
    // friendships, so a block between two non-owners leaves both edges to the
    // owner untouched and both members live. Without the per-viewer filter they
    // would go on reading each other's position.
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
    // The composed half of the fail-closed property `comparison-audience.spec`
    // proves on the helper: a degraded view is recoverable, a leaked one is not.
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

  // ── The title, and what may never move ─────────────────────────────────────

  it('takes the title identity off the creator own row, and no request can move it', async () => {
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    expect(cmp.provider).toBe(TITLE.provider);
    expect(cmp.externalId).toBe(TITLE.externalId);
    expect(cmp.mediaKind).toBe('anime');

    // The update request has no field that could reach any of the three. What it
    // CAN reach changes, which is what makes this a real control rather than a
    // no-op assertion.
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
    // A custom cover is a `library_item` the member owns, linked through
    // `coverItemId` and resolved into `imageUrl` at the WIRE layer. Snapshotting
    // a resolved row would publish one person's private library asset to
    // everybody in the comparison, so the read goes through the owner-scoped
    // repository (stored columns) and never through the cover resolver.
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
    // This is a second door onto an image url every member's client puts in an
    // href/src. The snapshot taken at creation came through the playlist's
    // https-only write choke; a steward's correction does not.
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

  // ── The per-viewer projection ─────────────────────────────────────────────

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
    // The dangle: the membership row keeps its pointer, and adding the title
    // back mints a new id, so the stored column outlives the copy. Reporting it
    // would tell somebody their binding is fine while it names nothing, and hide
    // the one repair only they can make — re-binding.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    w.untrack(OWNER, 'm-owner');

    const mine = (await w.svc.get(OWNER, cmp.id)).members.find(
      (m) => m.user.id === OWNER,
    );
    expect(mine?.hasBound).toBe(false);
    expect(mine?.mediaId).toBeUndefined();
    // The pointer itself is untouched — nothing repaired the row behind their
    // back, and re-binding is still what puts it right.
    expect(w.members.get(memberKey(cmp.id, OWNER))?.media).toBe('m-owner');
  });

  it('leaves everybody else reading from the stored pointer', async () => {
    // The stated remainder, pinned so it cannot change by accident: resolving
    // every member's binding would cost a point read per member on every read
    // including `list`, for a distinction nobody but its owner can act on. So a
    // companion whose copy is gone still reads as bound, and their position
    // still comes back as nothing to show rather than as having left.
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
    // Fails OPEN, unlike the progress read beside it. `false` is a positive
    // claim that a copy is not on somebody's playlist, and a database that could
    // not answer is no evidence for it — so a hiccup must not offer a repair for
    // a binding that is very likely fine.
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

  // ── Who may change what, and stewardship ──────────────────────────────────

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
    // Pin the order rather than racing the clock.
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
    // The CREATOR is a historical fact and always ships — constant whoever is
    // asking, so it supports no inference about who is currently present.
    expect(seen.owner).toBe(OWNER);
    expect(seen.members.map((m) => m.user.id).sort()).toEqual(
      [FRIEND, THIRD].sort(),
    );
    // And no `role: 'owner'` anywhere, so its absence cannot be read as "the
    // steward is live, accepted and hidden from me" — which could only mean a
    // block. The control: an unblocked non-steward sees the same absence.
    expect(seen.members.find((m) => m.role === 'owner')).toBeUndefined();
    const unblocked = await w.svc.get(THIRD, cmp.id);
    expect(unblocked.members.find((m) => m.role === 'owner')).toBeUndefined();
    // …and the steward's own row does carry it.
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

  // ── Inviting ──────────────────────────────────────────────────────────────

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
    // The unqualified id is skipped in silence — a per-id error would answer
    // "does this account exist" for anybody who wanted to ask.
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

  // ── Watchers: reading without showing ─────────────────────────────────────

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
    // An empty body must never quietly convert somebody into a watcher: the
    // arrangement the inviter offered does not change because a field was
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
    // The whole point of recording the kind on the PENDING row: it says what
    // was offered until the person answers it. Binding is not an answer — it
    // never touches `status` — so letting it write `kind: 'participant'` would
    // close the door they were actually offered without them agreeing to have
    // their position shown, by a step they took before deciding anything.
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
    // exactly where it found them — invited, absent from the progress list, and
    // believing otherwise. The refusal points at the door that does the whole
    // thing in one act.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);

    const message = await refusal(
      w.svc.bind(FRIEND, cmp.id, { mediaId: 'm-friend' } as never),
    );
    expect(message).toBe(
      'Accept the invitation first — your copy can come with it.',
    );
    expect(w.members.get(memberKey(cmp.id, FRIEND))?.media).toBeUndefined();

    // And that door does take the copy, so the refusal is directions rather
    // than a wall.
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
    // The one direction that does not move. The honest exit is to leave, and
    // the refusal says so.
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

  // ── Where everybody has got to: a position, not a pace ────────────────────

  it('counts the LENGTH of the marked set, not its largest entry', async () => {
    // People skip and people rewatch. A largest-entry count would claim every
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
    // Leaving them out would read as having left. Absence is never a low score.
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
    // They bound nothing, so they have no position — and their absence is what
    // they accepted, not a gap to explain.
    expect(seen.progress.map((p) => p.userId)).toEqual([OWNER]);
    // But anybody whose progress is in this is owed the knowledge of who
    // receives it, so the watcher is on the member list with their real kind.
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
    // Straight onto the stored row, bypassing every write that would have
    // upgraded the kind alongside it.
    const row = w.members.get(memberKey(cmp.id, FRIEND));
    w.members.set(memberKey(cmp.id, FRIEND), { ...row!, media: 'm-friend' });

    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('keeps an unanswered invitation out of the progress even though it carries a copy', async () => {
    // The accepted filter, on its own. Every other test in the row passes here
    // by construction — the kind is `participant`, the copy is bound and is a
    // copy of THIS title, the friendship is live and nobody is blocked — so the
    // only thing that can leave this member out is the status, and it must.
    //
    // Nothing writes this row any more — the guard on `bind` closed the route
    // that could, so this is defence in depth rather than a live case. Whether
    // one is STORED anywhere is a question about production data that this file
    // cannot answer, and the filter does not rest on the answer: it is the last
    // thing standing between a stored inconsistency and somebody's position
    // going in front of people who never asked for it.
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
    // ABSENT MEANS PARTICIPANT. `kind === "participant"` is FALSE for such a
    // row, so a list filtered that way would silently lose the very people it
    // exists to show.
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
    // Accepted as a participant is impossible without a copy, so this is the
    // pending case: invited, not yet answered.
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER]);
  });

  it('leaves an ACCEPTED participant with no copy out too, with every neighbouring clause satisfied', async () => {
    // The binding clause on its own, and the reason this exists beside the test
    // above: that one reaches the same answer through `status`, so the whole
    // suite stays green with `m.media` deleted from the filter. Every other
    // clause is arranged to PASS here — accepted, participant, visible to this
    // viewer, and the viewer accepted — so the pointer is the only thing left
    // that can exclude the row, and deleting it from the filter fails this.
    //
    // Accepted-with-no-copy is not reachable through this service: `bind` and
    // `acceptWithMedia` each write `media` and `kind` in one statement, and
    // accepting without a copy is the WATCHER door. So the row goes straight
    // into the store, the way the pending one beside it does, and for the same
    // reason — the filter is the last thing standing between a stored
    // inconsistency and a member being published as having watched nothing.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    const row = w.members.get(memberKey(cmp.id, FRIEND))!;
    delete (row as { media?: string }).media;
    w.members.set(memberKey(cmp.id, FRIEND), row);
    // Asserted, not assumed: a test that passed because one of THESE excluded
    // the row would be pinning a clause it does not name.
    expect(row.status).toBe('accepted');
    expect(row.kind).toBe('participant');

    const seen = await w.svc.progress(OWNER, cmp.id);
    // The members list filters on the visible set alone, so FRIEND appearing
    // here is the proof that `ctx.visible.has(m.user)` is not what dropped them.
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
    // since moves only the newer one. One run seen at two moments — not an
    // error, and not something to pick a winner of.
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
    // ABSENT is "no capture rows" — a title marked before the capture existed,
    // or through a path that did not write it. It is not "never watched".
    expect(
      seen.progress.find((p) => p.userId === FRIEND)?.lastWatchedDay,
    ).toBeUndefined();
  });

  it('orders the progress by joinedAt and NEVER by position', async () => {
    // This is the most rankable shape the comparison family has shipped — the
    // subject is identical by construction, so `furthest` and `watched` sort
    // cleanly and the leaderboard writes itself unless it is refused. Both
    // directions are checked, because a stable order under one arrangement of
    // the numbers proves nothing.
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

    // Flip who is furthest. The order must not move.
    w.mark(OWNER, 'm-owner', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    w.mark(FRIEND, 'm-friend', [1]);
    expect(
      (await w.svc.progress(OWNER, cmp.id)).progress.map((p) => p.userId),
    ).toEqual([OWNER, FRIEND, THIRD]);
  });

  it('breaks a joinedAt tie by user id, and members by display name — so the two must be joined on userId', async () => {
    // `members` breaks ties by display NAME and `progress` by USER ID, so two
    // people who joined in the same instant sit in OPPOSITE orders in arrays of
    // identical length. An index zip then prints one person's name over another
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
    // And no day is reported for a binding that dangles: the capture rows are
    // keyed by the media id, so any that survive describe a record they no
    // longer have.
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

  // ── What the pushes say ───────────────────────────────────────────────────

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

    // Control: the same invitation at the other kind does ask.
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
    // **The kind and the id are ONE assertion, and this is the inverted form of
    // a test that used to demand no id at all.** `PushNotificationData.kind` is
    // a closed enum with a written tap contract per value: `comparison` resolves
    // `entityId` against `tracker_comparison` (`/social/compare/<entityId>`),
    // and `mediaComparison` resolves it against THIS table
    // (`/social/watch/<entityId>`). Before that second value existed the id had
    // to be withheld, and this test demanded it was — which cost every
    // invitation its tap, since the `/social` fallback is the people-only tab
    // and watching-together is not surfaced there at all.
    //
    // So this asserts the PAIR, and the pair is what a future edit must not
    // split. Assert the kind and not just the presence of an id: an id sent back
    // under `comparison` would satisfy "an entityId travelled" while pointing
    // every tap at a lookup against the wrong rows, and a miss there looks
    // exactly like a comparison that was deleted.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    expect(w.pushes[0].payload.data.kind).toBe('mediaComparison');
    expect(w.pushes[0].payload.data.entityId).toBe(cmp.id);
    // `collapseKey` carries the id too, and always has — it is a de-duplication
    // key, never a route. It stays namespaced so it can never collide with a
    // tracker comparison's for the same id.
    expect(w.pushes[0].payload.data.collapseKey).toBe(
      `media-comparison-invite-${cmp.id}`,
    );
  });

  it('sends the same pair when somebody joins, not just when they are invited', async () => {
    // The join push is a second publisher of the same tap contract, and it was
    // the one the old test did not cover — so switching only the invite would
    // have left "Sam is following along now" landing on `/social` with nothing
    // to show. Both must carry the kind, and each its own collapse key.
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
    // **The half neither side can check alone.** The chat wire carries
    // `ChatNudgeData`, an allowlist COPY built by the real `toChatNudgeData` —
    // so the id this service now sends is only useful if it survives that
    // narrowing, and the Discord renderer's guard is `entityId ? route :
    // fallback`. Before the switch, every watching-together nudge took the
    // fallback and no leak could be hiding behind an id that was never sent.
    // Sending one is what puts the two halves in contact, so they are checked
    // together here, against the real narrowing rather than a re-description of
    // it.
    //
    // `nudgePath('mediaComparison', id)` → `/social/watch/:id` is proved in the
    // bot's own suite; what this pins is that the bot is HANDED the kind and the
    // id it needs to get there.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    const narrowed = toChatNudgeData(w.pushes[0].payload.data as never);
    expect(narrowed.kind).toBe('mediaComparison');
    expect(narrowed.entityId).toBe(cmp.id);
    // Read back through an index signature for the two assertions below: the
    // fields being checked for are ones `ChatNudgeData` does not declare, which
    // is the point — the type says they cannot be here and this says they are
    // not, and only the second survives a payload built with `as never`.
    const bag = narrowed as unknown as Record<string, unknown>;

    // And the thing the id must not drag along with it. `actorId` is a Pendi
    // user id and the join push interpolates one into its collapse key, which is
    // exactly why the narrowing drops the first and digests the second. Asserted
    // over the SERIALISED bytes and against every id in play, because "no
    // actorId key" would pass while the value rode along inside another field.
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
    // joiner's user id. So this is the publisher where a verbatim `collapseKey`
    // would leak, and the one the digest exists for.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await settle();
    w.pushes.length = 0;
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();
    expect(w.pushes[0].payload.data.collapseKey).toContain(FRIEND);
    const narrowed = toChatNudgeData(w.pushes[0].payload.data as never);
    expect(JSON.stringify(narrowed)).not.toContain(FRIEND);
    // Still addressable: the digest replaced the key without costing the tap.
    expect(narrowed.entityId).toBe(cmp.id);
  });

  it('refuses to start with somebody you blocked, even if the friendship survived', async () => {
    // Blocking severs the friendship, so this is normally unreachable — but
    // `ModerationService.block` swallows a failed sever, and a surviving edge
    // must not become a way to start a shared arrangement with somebody you
    // blocked.
    const w = build(twoFriends({ blocks: [[OWNER, FRIEND]] }));
    await expect(
      w.svc.create(OWNER, friendReq() as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await settle();
    expect(w.pushes).toHaveLength(0);
  });

  it('leaves a blocked circle-mate out of the arrangement entirely, not just out of the push', async () => {
    // Suppressing the push alone would still land the invitation ROW, so a
    // blocked person would find a pending arrangement about the blocker's
    // progress sitting in their list.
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
 * Every write announces itself.
 *
 * `media-comparison-fanout.spec.ts` proves the fan-out decides its audience
 * correctly; this proves the service ASKS it to. The two are separate failures
 * and only the second is silent — a write path that simply never calls it leaves
 * a correct fan-out sitting unused, which is the exact state this feature was in
 * before, and no test of the fan-out alone would notice.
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
    // The pending invitee hears it: the invitation IS the news, and this is what
    // makes it appear in an open client at the moment the push goes out rather
    // than on next refresh.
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

    // Leaving reaches the steward AND the leaver — whose own devices have to
    // drop a comparison they are no longer a member of, and who is not in the
    // membership rows any more to be found by the ordinary path.
    w.emits.length = 0;
    await w.svc.leave(FRIEND, cmp.id);
    expect(idsFor(w.emits)).toEqual([FRIEND, OWNER].sort());
  });

  it('announces a deletion to people whose rows it just deleted', async () => {
    // The ordering is the whole test: the audience is resolved BEFORE the member
    // rows go, because afterwards there is nobody left to work out who needed
    // telling — and a client that never hears keeps showing a comparison that no
    // longer exists until it is reloaded.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();

    w.emits.length = 0;
    await w.svc.remove(OWNER, cmp.id);
    expect(idsFor(w.emits)).toEqual([FRIEND]);
    expect(w.emits[0]?.type).toBe('media.comparison.changed');
    // And the rows really are gone, so this could only have come from an
    // audience captured first.
    expect(w.members.get(memberKey(cmp.id, FRIEND))).toBeUndefined();
  });

  it('tells nobody about a display edit that changed nothing', async () => {
    // `update` returns early on an empty patch, so there is no change to
    // announce — and a cue with nothing behind it costs every member a refetch.
    const w = build(twoFriends());
    const cmp = await w.svc.create(OWNER, friendReq() as never);
    await w.svc.accept(FRIEND, cmp.id, { mediaId: 'm-friend' } as never);
    await settle();

    w.emits.length = 0;
    await w.svc.update(OWNER, cmp.id, {} as never);
    expect(w.emits).toEqual([]);

    // Control: a real edit does announce, so the assertion above is the early
    // return doing the work and not a fan-out that is never called at all.
    await w.svc.update(OWNER, cmp.id, { title: 'Frieren' } as never);
    expect(idsFor(w.emits)).toEqual([FRIEND]);
  });

  it('leaves an ex-friend out of the cue, exactly as it leaves them out of the read', async () => {
    // The service reads `liveIds`/`visibleIds` THROUGH the fan-out, so this is
    // the property that split cannot break: somebody a read would not show is
    // somebody a cue does not reach.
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
