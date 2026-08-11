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
 * **Both comparison families are swept, and they are checked separately here on
 * purpose.** They are two tables with two id spaces, and a cascade that reached
 * only one of them would leave exactly the unreachable rows this test exists to
 * prevent — while still passing every assertion written about the other. The
 * per-family assertions below are what make "we swept comparisons" mean "we
 * swept BOTH".
 *
 * Only the cascade is exercised here; the rest of `deleteCircle` has its own
 * coverage.
 */
describe('deleteCircle → comparisons', () => {
  const OWNER = 'u-owner';
  const CIRCLE = 'c1';

  function build() {
    const trackerRows = [
      { id: 'cmp1', audienceId: CIRCLE },
      { id: 'cmp2', audienceId: CIRCLE },
    ];
    // Different ids from the tracker rows', because they are a different table:
    // a cascade that swept one list twice would look identical to a correct one
    // if both families shared an id space in the fixture.
    const mediaRows = [
      { id: 'mcmp1', audienceId: CIRCLE },
      { id: 'mcmp2', audienceId: CIRCLE },
    ];
    const trackerComparisons = {
      listByAudienceId: jest.fn(async () => trackerRows),
      removeByAudienceId: jest.fn(async (_audienceId: string) => undefined),
    };
    const comparisonMembers = {
      removeAllForComparison: jest.fn(
        async (_comparisonId: string) => undefined,
      ),
    };
    const mediaComparisons = {
      listByAudienceId: jest.fn(async () => mediaRows),
      removeByAudienceId: jest.fn(async (_audienceId: string) => undefined),
    };
    const mediaComparisonMembers = {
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
      mediaComparisons as never,
      mediaComparisonMembers as never,
      undefined, // mail
      undefined, // realtime
      undefined, // notifications
    );
    return {
      svc,
      trackerComparisons,
      comparisonMembers,
      mediaComparisons,
      mediaComparisonMembers,
    };
  }

  it('takes every tracker comparison scoped to the circle, and their member rows with them', async () => {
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

  it('takes every media comparison scoped to the circle, and their member rows with them', async () => {
    const w = build();
    await w.svc.deleteCircle(OWNER, CIRCLE);

    expect(
      w.mediaComparisonMembers.removeAllForComparison.mock.calls.map(
        (c) => c[0],
      ),
    ).toEqual(['mcmp1', 'mcmp2']);
    expect(w.mediaComparisons.removeByAudienceId).toHaveBeenCalledWith(CIRCLE);
    const lastMemberSweep =
      w.mediaComparisonMembers.removeAllForComparison.mock.invocationCallOrder.at(
        -1,
      );
    const [comparisonSweep] =
      w.mediaComparisons.removeByAudienceId.mock.invocationCallOrder;
    expect(lastMemberSweep).toBeLessThan(comparisonSweep);
  });

  it('sweeps each family through its own repository, never one through the other', async () => {
    const w = build();
    await w.svc.deleteCircle(OWNER, CIRCLE);

    // The two id spaces are different tables. Passing a media comparison id to
    // the tracker membership sweep would delete nothing and strand the rows,
    // which is invisible to a test that only counts calls.
    const trackerSwept =
      w.comparisonMembers.removeAllForComparison.mock.calls.map((c) => c[0]);
    const mediaSwept =
      w.mediaComparisonMembers.removeAllForComparison.mock.calls.map(
        (c) => c[0],
      );
    expect(trackerSwept.some((id) => String(id).startsWith('mcmp'))).toBe(
      false,
    );
    expect(mediaSwept.every((id) => String(id).startsWith('mcmp'))).toBe(true);
  });
});
