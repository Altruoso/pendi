import type { MediaComparisonMemberRow, MediaComparisonRow } from '@pendi/data';
import { MediaComparisonFanoutService } from './media-comparison-fanout.service';
import { MediaComparisonsService } from './media-comparisons.service';

/**
 * Finding out you are watching the same thing.
 *
 * **This is the most delicate read in the feature, because a playlist is
 * private and "who else is watching this" is a question about other people's
 * private data.** Four clauses stand between the question and an answer, and
 * they are proved here one at a time — each with the other three satisfied, so
 * a test that goes green is testing the clause it names and nothing else.
 *
 *  1. The candidate set is the viewer's ACCEPTED friendships, and nothing wider.
 *  2. Blocks are excluded both ways, and the read fails CLOSED.
 *  3. Both sides opted in, per title.
 *  4. The viewer tracks the title.
 *
 * Clauses 1 and 2 are the API's, because no repository over `tracked_media` can
 * see a friendship or a block — those decide what goes into `candidateUserIds`.
 * Clauses 3 and 4 belong to `TrackedMediaRepository.openCompanions`, whose
 * SIGNATURE is the gate: it cannot answer without being handed an
 * already-consented candidate set, and it enforces the symmetry in its own
 * query. Its half is tested against real SQL in
 * `packages/ts/data/src/repositories/media-companions.repository.test.ts`; what
 * is proved here is that the service hands it the right set and hides nothing
 * behind it.
 *
 * The fake `openCompanions` below therefore reproduces the repository's own
 * contract — including the symmetry and the fail-closed on the viewer's own row
 * — so clauses 3 and 4 are exercised through the same shape the real one has,
 * rather than through a stub that always says yes.
 */

const VIEWER = 'u-viewer';
const FRIEND = 'u-friend';
const OTHER_FRIEND = 'u-other-friend';
const PENDING_FRIEND = 'u-pending';
const BLOCKED_FRIEND = 'u-blocked';
const STRANGER = 'u-stranger';

const TITLE = { provider: 'anilist', externalId: 'a-1' } as const;

const pairKey = (a: string, b: string) => [a, b].sort().join('~');
const memberKey = (comparisonId: string, userId: string) =>
  `${comparisonId}~${userId}`;

interface Seed {
  friends?: Array<[string, string, 'accepted' | 'pending']>;
  blocks?: Array<[string, string]>;
  /** Who has this title on their playlist AND has turned the switch on. Absent
   *  from this list means either — the two are indistinguishable from outside,
   *  which is the point of the switch. */
  openOn?: string[];
  /** Comparisons that already exist: `[id, members]`, members as
   *  `[userId, status]`. */
  existing?: Array<[string, Array<[string, 'accepted' | 'pending']>]>;
  /** Make the block read throw. */
  breakBlocks?: boolean;
}

function build(seed: Seed = {}) {
  const friends = new Map<string, string>();
  for (const [a, b, status] of seed.friends ?? []) {
    friends.set(pairKey(a, b), status);
  }
  const blockPairs = new Set<string>(
    (seed.blocks ?? []).map(([a, b]) => pairKey(a, b)),
  );
  const open = new Set(seed.openOn ?? []);

  const comparisons = new Map<string, MediaComparisonRow>();
  const members = new Map<string, MediaComparisonMemberRow>();
  for (const [id, rows] of seed.existing ?? []) {
    comparisons.set(id, {
      id,
      owner: VIEWER,
      scope: 'friend',
      mediaKind: 'anime',
      provider: TITLE.provider,
      externalId: TITLE.externalId,
      title: 'Frieren',
      createdAt: '2026-01-01T00:00:00.000Z',
    } as MediaComparisonRow);
    for (const [user, status] of rows) {
      members.set(memberKey(id, user), {
        comparison: id,
        user,
        status,
        role: user === VIEWER ? 'owner' : 'member',
        kind: 'participant',
        joinedAt: '2026-01-01T00:00:00.000Z',
      });
    }
  }

  const comparisonsRepo = {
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
  };
  const membersRepo = {
    listByComparison: jest.fn(async (cid: string) =>
      [...members.values()].filter((m) => m.comparison === cid),
    ),
    listByUser: jest.fn(async (uid: string) =>
      [...members.values()].filter((m) => m.user === uid),
    ),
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
    get: jest.fn(async () => null),
    listByCircle: jest.fn(async () => []),
  };
  const trackedRepo = {
    byId: jest.fn(async () => null),
    /**
     * The real method's contract, reproduced: the viewer rides along in the same
     * lookup, and if THEIR own row does not come back open the answer is empty.
     * Clause 3's symmetry and clause 4 both fall out of that, exactly as they do
     * in the query.
     */
    openCompanions: jest.fn(
      async (
        _provider: string,
        _externalId: string,
        viewerUserId: string,
        candidateUserIds: string[],
      ) => {
        if (!candidateUserIds.length) return [];
        if (!open.has(viewerUserId)) return [];
        return candidateUserIds.filter(
          (id) => id !== viewerUserId && open.has(id),
        );
      },
    ),
  };
  const countersRepo = { lastDay: jest.fn(async () => undefined) };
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
  const blocks = {
    blockedEitherWayIds: jest.fn(async (userId: string) => {
      if (seed.breakBlocks) throw new Error('surreal is having a moment');
      return [...blockPairs].flatMap((pair) => {
        const [a, b] = pair.split('~');
        if (a === userId) return [b];
        if (b === userId) return [a];
        return [];
      });
    }),
  };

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
    // The real fan-out over the same fakes — it is how this service reads
    // `liveIds`/`visibleIds`, and discovery is nothing but those two rules. No
    // realtime hub: nothing in this file writes, so nothing here emits.
    new MediaComparisonFanoutService(
      comparisonsRepo as never,
      membersRepo as never,
      friendshipsRepo as never,
      circleMembersRepo as never,
      blocks as never,
    ),
  );

  return { svc, trackedRepo, comparisons, members };
}

/** Everyone in this file is a friend of the viewer unless a test says otherwise,
 *  so a clause under test is never masked by clause 1 failing first. */
const allFriends: Seed['friends'] = [
  [VIEWER, FRIEND, 'accepted'],
  [VIEWER, OTHER_FRIEND, 'accepted'],
  [VIEWER, PENDING_FRIEND, 'pending'],
  [VIEWER, BLOCKED_FRIEND, 'accepted'],
];

const ask = (svc: MediaComparisonsService) =>
  svc.companions(VIEWER, TITLE.provider, TITLE.externalId);

describe('companions — clause 1: the candidate set is accepted friendships, and nothing wider', () => {
  it('never reaches somebody the viewer is not friends with, however open they are', async () => {
    const { svc, trackedRepo } = build({
      friends: allFriends,
      // The stranger has this title and has opted in. They are still not an
      // answer, because the question starts from the friend list rather than
      // from "everyone tracking this" filtered down.
      openOn: [VIEWER, FRIEND, STRANGER],
    });

    const out = await ask(svc);
    expect(out.companions.map((c) => c.user.id)).toEqual([FRIEND]);
    // And the stranger was never even offered to the repository — there is no
    // page size, offset or title that could walk this into strangers.
    const candidates = trackedRepo.openCompanions.mock.calls[0][3] as string[];
    expect(candidates).not.toContain(STRANGER);
  });

  it('excludes a friendship that has not been accepted', async () => {
    const { svc, trackedRepo } = build({
      friends: allFriends,
      openOn: [VIEWER, PENDING_FRIEND],
    });

    expect((await ask(svc)).companions).toEqual([]);
    const candidates = trackedRepo.openCompanions.mock.calls[0][3] as string[];
    expect(candidates).not.toContain(PENDING_FRIEND);
  });

  it('answers empty without asking at all when the viewer has no accepted friends', async () => {
    const { svc, trackedRepo } = build({
      friends: [[VIEWER, PENDING_FRIEND, 'pending']],
      openOn: [VIEWER, PENDING_FRIEND],
    });

    expect((await ask(svc)).companions).toEqual([]);
    expect(trackedRepo.openCompanions).not.toHaveBeenCalled();
  });
});

describe('companions — clause 2: blocks both ways, failing closed', () => {
  it('excludes a blocked friend whichever direction the block runs', async () => {
    for (const pair of [
      [VIEWER, BLOCKED_FRIEND],
      [BLOCKED_FRIEND, VIEWER],
    ] as Array<[string, string]>) {
      const { svc, trackedRepo } = build({
        friends: allFriends,
        blocks: [pair],
        openOn: [VIEWER, FRIEND, BLOCKED_FRIEND],
      });

      const out = await ask(svc);
      expect(out.companions.map((c) => c.user.id)).toEqual([FRIEND]);
      const candidates = trackedRepo.openCompanions.mock
        .calls[0][3] as string[];
      expect(candidates).not.toContain(BLOCKED_FRIEND);
    }
  });

  it('answers nobody when the block list cannot be read, rather than a list computed without it', async () => {
    // Fail CLOSED, and BEFORE the candidate set is built: a degraded answer is
    // recoverable, and a leaked one is not.
    const { svc, trackedRepo } = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND, OTHER_FRIEND],
      breakBlocks: true,
    });

    const out = await ask(svc);
    expect(out.companions).toEqual([]);
    expect(trackedRepo.openCompanions).not.toHaveBeenCalled();
    // The echo still comes back, so a late answer can be matched to the title
    // that asked for it.
    expect(out.provider).toBe(TITLE.provider);
    expect(out.externalId).toBe(TITLE.externalId);
  });
});

describe('companions — clauses 3 and 4: both sides opted in, per title', () => {
  it('leaves out a friend who has the title but has not opted in', async () => {
    const { svc } = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND], // OTHER_FRIEND is not open
    });
    expect((await ask(svc)).companions.map((c) => c.user.id)).toEqual([FRIEND]);
  });

  it('tells the viewer about nobody until they have opted in themselves', async () => {
    // Symmetric because the disclosure is: nobody learns what is on somebody's
    // playlist without being findable on it themselves. "We are both watching
    // this" is not a fact either person owns alone.
    const closed = build({
      friends: allFriends,
      openOn: [FRIEND, OTHER_FRIEND], // …but not the viewer
    });
    expect((await ask(closed.svc)).companions).toEqual([]);

    const opened = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND, OTHER_FRIEND],
    });
    expect(
      (await ask(opened.svc)).companions.map((c) => c.user.id).sort(),
    ).toEqual([FRIEND, OTHER_FRIEND].sort());
  });

  it('answers empty for a viewer who does not track the title at all', async () => {
    // Clause 4 falls out of clause 3: somebody with no row cannot come back
    // open. It is stated separately because it anchors the question to
    // something they did.
    const { svc } = build({ friends: allFriends, openOn: [FRIEND] });
    expect((await ask(svc)).companions).toEqual([]);
  });

  it('passes the viewer id through, so the repository can enforce the symmetry itself', async () => {
    const { svc, trackedRepo } = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND],
    });
    await ask(svc);
    const [provider, externalId, viewerId] =
      trackedRepo.openCompanions.mock.calls[0];
    expect(provider).toBe(TITLE.provider);
    expect(externalId).toBe(TITLE.externalId);
    expect(viewerId).toBe(VIEWER);
  });
});

describe('companions — what the answer may and may not carry', () => {
  it('carries no progress, and nothing that could stand in for it', async () => {
    // Where somebody has got to is what a comparison is FOR, and a comparison is
    // accepted before it is read. A discovery answer that leaked a chapter
    // number would hand out the whole feature without anybody agreeing to it.
    const { svc } = build({ friends: allFriends, openOn: [VIEWER, FRIEND] });
    const out = await ask(svc);

    expect(out.companions).toHaveLength(1);
    expect(Object.keys(out.companions[0]).sort()).toEqual(['user']);
    const serialized = JSON.stringify(out);
    for (const leak of [
      'watched',
      'furthest',
      'completedAt',
      'lastWatchedDay',
      'watchedEpisodes',
    ]) {
      expect(serialized).not.toContain(leak);
    }
  });

  it('is an ordinary empty answer, never an error', async () => {
    const { svc } = build({ friends: allFriends, openOn: [VIEWER] });
    await expect(ask(svc)).resolves.toEqual({
      provider: TITLE.provider,
      externalId: TITLE.externalId,
      companions: [],
    });
  });

  it('answers empty rather than throwing when the title is not named', async () => {
    const { svc } = build({ friends: allFriends, openOn: [VIEWER, FRIEND] });
    expect((await svc.companions(VIEWER, '', '')).companions).toEqual([]);
  });

  it('points at an existing comparison so the surface offers open rather than a second invitation', async () => {
    const { svc } = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND],
      existing: [
        [
          'mcmp1',
          [
            [VIEWER, 'accepted'],
            // The other side may still be PENDING — that is exactly the case
            // this field exists to stop being invited again.
            [FRIEND, 'pending'],
          ],
        ],
      ],
    });

    const out = await ask(svc);
    expect(out.companions).toEqual([
      expect.objectContaining({ comparisonId: 'mcmp1' }),
    ]);
  });

  it('offers nothing to open for a comparison the viewer has not answered yet', async () => {
    // There is nothing to "open" until they have said yes, and the invitation is
    // answered somewhere else.
    const { svc } = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND],
      existing: [
        [
          'mcmp1',
          [
            [VIEWER, 'pending'],
            [FRIEND, 'accepted'],
          ],
        ],
      ],
    });

    const out = await ask(svc);
    expect(out.companions.map((c) => c.user.id)).toEqual([FRIEND]);
    expect(out.companions[0].comparisonId).toBeUndefined();
  });

  it('does not offer a comparison whose relationship has lapsed', async () => {
    // Consent is re-derived here like everywhere else. The friend is still open
    // on the title — the discovery answer stands — but the dormant comparison is
    // not something to reopen.
    const { svc } = build({
      friends: [
        [VIEWER, FRIEND, 'accepted'],
        [VIEWER, OTHER_FRIEND, 'accepted'],
      ],
      openOn: [VIEWER, FRIEND],
      existing: [
        [
          'mcmp1',
          [
            [VIEWER, 'accepted'],
            // OTHER_FRIEND owns nothing here; the row belongs to a person whose
            // friendship with the comparison's owner (VIEWER) is gone.
            [STRANGER, 'accepted'],
          ],
        ],
      ],
    });

    const out = await ask(svc);
    expect(out.companions.map((c) => c.user.id)).toEqual([FRIEND]);
    expect(out.companions[0].comparisonId).toBeUndefined();
  });

  it('does not offer a comparison about a different title', async () => {
    const { svc, comparisons } = build({
      friends: allFriends,
      openOn: [VIEWER, FRIEND],
      existing: [
        [
          'mcmp1',
          [
            [VIEWER, 'accepted'],
            [FRIEND, 'accepted'],
          ],
        ],
      ],
    });
    // `(provider, externalId)` is the identity, and neither half identifies
    // anything alone — so a matching provider with a different entry is a
    // different title.
    comparisons.set('mcmp1', {
      ...comparisons.get('mcmp1')!,
      externalId: 'a-999',
    });

    const out = await ask(svc);
    expect(out.companions[0].comparisonId).toBeUndefined();
  });
});
