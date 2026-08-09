import { CirclesService } from '../circles/circles.service';

/**
 * A circle-scoped comparison must not outlive its circle.
 *
 * Left behind it becomes a group nobody is in: every read re-checks live circle
 * membership, so nobody would ever be live in it again — an unreachable row and
 * an unreachable member row per participant, for good. Account deletion already
 * sweeps these in SQL (`purge.ts`); this is the same cascade for the far more
 * ordinary case of somebody simply deleting a circle.
 *
 * Only the cascade is exercised here; the rest of `deleteCircle` has its own
 * coverage.
 */
describe('deleteCircle → tracker comparisons', () => {
  const OWNER = 'u-owner';
  const CIRCLE = 'c1';

  function build() {
    const comparisonRows = [
      { id: 'cmp1', audienceId: CIRCLE },
      { id: 'cmp2', audienceId: CIRCLE },
    ];
    const trackerComparisons = {
      listByAudienceId: jest.fn(async () => comparisonRows),
      removeByAudienceId: jest.fn(async (_audienceId: string) => undefined),
    };
    const comparisonMembers = {
      removeAllForComparison: jest.fn(
        async (_comparisonId: string) => undefined,
      ),
    };
    const svc = new CirclesService(
      { remove: jest.fn(async () => undefined) } as never, // circles
      {
        get: jest.fn(async () => ({ role: 'owner' })),
        listByCircle: jest.fn(async () => []),
        removeAllForCircle: jest.fn(async () => undefined),
      } as never, // members
      { removeForCircle: jest.fn(async () => undefined) } as never, // invites
      {
        listByCircle: jest.fn(async () => []),
        removeForCircle: jest.fn(async () => undefined),
      } as never, // hangouts
      {} as never, // windows
      {} as never, // friendships
      {} as never, // users
      {} as never, // avatars
      { removeForConversation: jest.fn(async () => undefined) } as never,
      {} as never, // blocks
      { removeForConversation: jest.fn(async () => undefined) } as never,
      {} as never, // availabilityService
      {} as never, // visibility
      {} as never, // availabilityNotifier
      {} as never, // plans
      {} as never, // config
      { deleteByPrefix: jest.fn(async () => undefined) } as never, // storage
      {} as never, // userResolver
      trackerComparisons as never,
      comparisonMembers as never,
      undefined, // mail
      undefined, // realtime
      undefined, // notifications
    );
    return { svc, trackerComparisons, comparisonMembers };
  }

  it('takes every comparison scoped to the circle, and their member rows with them', async () => {
    const w = build();
    await w.svc.deleteCircle(OWNER, CIRCLE);

    // Member rows FIRST: the comparison row is the only thing that names them,
    // so dropping it first would orphan them where nothing can find them again.
    expect(
      w.comparisonMembers.removeAllForComparison.mock.calls.map((c) => c[0]),
    ).toEqual(['cmp1', 'cmp2']);
    expect(w.trackerComparisons.removeByAudienceId).toHaveBeenCalledWith(
      CIRCLE,
    );
    const lastMemberSweep =
      w.comparisonMembers.removeAllForComparison.mock.invocationCallOrder.at(
        -1,
      );
    const [comparisonSweep] =
      w.trackerComparisons.removeByAudienceId.mock.invocationCallOrder;
    expect(lastMemberSweep).toBeLessThan(comparisonSweep);
  });
});
