import type { ComparisonMemberRow } from '@pendi/data';
import {
  liveMemberIds,
  visibleMemberIds,
  type ComparisonAudienceDeps,
} from './comparison-audience';

/**
 * The consent rule itself, exercised directly against plain objects.
 *
 * Everything else in this feature — the reads, the chart, the live fan-out —
 * asks these two functions who is allowed to be where. That makes them worth
 * testing at this altitude and not only through a service: every branch here is
 * one sentence, and a branch that quietly stops working is a branch that leaks
 * somebody's daily numbers.
 */

const OWNER = 'u-owner';
const FRIEND = 'u-friend';
const THIRD = 'u-third';

const row = (user: string, over: Partial<ComparisonMemberRow> = {}) =>
  ({
    comparison: 'cmp1',
    user,
    status: 'accepted',
    role: user === OWNER ? 'owner' : 'member',
    joinedAt: '2026-08-01T00:00:00Z',
    ...over,
  }) as ComparisonMemberRow;

const friendship = (pairs: Array<[string, string, string]>) =>
  ({
    between: jest.fn(async (a: string, b: string) => {
      const hit = pairs.find(
        ([x, y]) => (x === a && y === b) || (x === b && y === a),
      );
      return hit
        ? { requester: hit[0], addressee: hit[1], status: hit[2] }
        : null;
    }),
  }) as unknown as ComparisonAudienceDeps['friendships'];
const circle = (members: Record<string, string[]>) =>
  ({
    get: jest.fn(async (cid: string, uid: string) =>
      members[cid]?.includes(uid) ? { circle: cid, user: uid } : null,
    ),
  }) as unknown as ComparisonAudienceDeps['circleMembers'];
const blockList = (pairs: Array<[string, string]>) => ({
  blockedEitherWayIds: jest.fn(async (userId: string) =>
    pairs.flatMap(([a, b]) => (a === userId ? [b] : b === userId ? [a] : [])),
  ),
});

describe('liveMemberIds — friend scope', () => {
  const comparison = { scope: 'friend' as const, owner: OWNER };

  it('anchors on the owner, who cannot lapse', async () => {
    const deps = {
      friendships: friendship([]),
      circleMembers: circle({}),
    };
    const live = await liveMemberIds(deps, comparison, [row(OWNER)]);
    // Friend-scope owners never leave — they delete instead — so there is no
    // edge to check and nothing that could make them dormant in their own.
    expect([...live]).toEqual([OWNER]);
    expect(deps.friendships.between).not.toHaveBeenCalled();
  });

  it('keeps a member whose friendship with the owner is accepted', async () => {
    const deps = {
      friendships: friendship([[OWNER, FRIEND, 'accepted']]),
      circleMembers: circle({}),
    };
    const live = await liveMemberIds(deps, comparison, [
      row(OWNER),
      row(FRIEND),
    ]);
    expect(live.has(FRIEND)).toBe(true);
  });

  it('drops one whose friendship has ended or was never accepted', async () => {
    const gone = {
      friendships: friendship([]),
      circleMembers: circle({}),
    };
    const pending = {
      friendships: friendship([[OWNER, FRIEND, 'pending']]),
      circleMembers: circle({}),
    };
    // An `accepted` MEMBER row is not evidence of a live relationship, which is
    // the entire reason this is recomputed rather than read.
    expect(
      (await liveMemberIds(gone, comparison, [row(OWNER), row(FRIEND)])).has(
        FRIEND,
      ),
    ).toBe(false);
    expect(
      (await liveMemberIds(pending, comparison, [row(OWNER), row(FRIEND)])).has(
        FRIEND,
      ),
    ).toBe(false);
  });

  it('treats an unreadable friendship as not live', async () => {
    const deps = {
      friendships: {
        between: jest.fn(async () => {
          throw new Error('surreal is down');
        }),
      },
      circleMembers: circle({}),
    };
    const live = await liveMemberIds(deps, comparison, [
      row(OWNER),
      row(FRIEND),
    ]);
    // Failing open here would show a stranger's series during an outage.
    expect(live.has(FRIEND)).toBe(false);
  });
});

describe('liveMemberIds — circle scope', () => {
  const comparison = {
    scope: 'circle' as const,
    owner: OWNER,
    audienceId: 'c-1',
  };

  it('follows current circle membership, owner included', async () => {
    const deps = {
      friendships: friendship([]),
      circleMembers: circle({ 'c-1': [FRIEND] }),
    };
    const live = await liveMemberIds(deps, comparison, [
      row(OWNER),
      row(FRIEND),
    ]);
    // The owner is checked like anybody else: an owner who left the circle has
    // left the audience, and keeping them would be the leak, not a courtesy.
    expect([...live]).toEqual([FRIEND]);
  });

  it('gives nobody the audience when the circle id is missing', async () => {
    const deps = {
      friendships: friendship([]),
      circleMembers: circle({ 'c-1': [OWNER, FRIEND] }),
    };
    const live = await liveMemberIds(
      { ...deps },
      { scope: 'circle', owner: OWNER },
      [row(OWNER), row(FRIEND)],
    );
    expect([...live]).toEqual([]);
  });
});

describe('visibleMemberIds', () => {
  const live = new Set([OWNER, FRIEND, THIRD]);

  it('hides each side of a block from the other, and nobody else', async () => {
    const blocks = blockList([[OWNER, FRIEND]]);
    // Mutual-effect: it does not matter who pressed the button.
    expect([...(await visibleMemberIds(blocks, OWNER, live))].sort()).toEqual(
      [OWNER, THIRD].sort(),
    );
    expect([...(await visibleMemberIds(blocks, FRIEND, live))].sort()).toEqual(
      [FRIEND, THIRD].sort(),
    );
    // The uninvolved member still sees the whole group. A block is between two
    // people; it must not quietly evict either of them from a shared circle.
    expect([...(await visibleMemberIds(blocks, THIRD, live))].sort()).toEqual(
      [...live].sort(),
    );
  });

  it('is a no-op when nobody has blocked anybody', async () => {
    const visible = await visibleMemberIds(blockList([]), OWNER, live);
    expect([...visible].sort()).toEqual([...live].sort());
  });

  it('fails closed when the block list cannot be read', async () => {
    const blocks = {
      blockedEitherWayIds: jest.fn(async () => {
        throw new Error('surreal is down');
      }),
    };
    // A degraded chart is recoverable; a leaked one is not. The viewer keeps
    // only themselves rather than being shown people who may have blocked them.
    expect([...(await visibleMemberIds(blocks, OWNER, live))]).toEqual([OWNER]);
  });
});
