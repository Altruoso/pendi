import { CirclesService } from '../circles/circles.service';

/**
 * A circle-scoped comparison left behind becomes a group nobody is in: every
 * read re-checks live circle membership, so the row and one member row per
 * participant are unreachable for good.
 *
 * The two comparison families are checked SEPARATELY: they are two tables with
 * two id spaces, so a cascade reaching only one still passes every assertion
 * written about the other.
 */
describe('deleteCircle → comparisons', () => {
  const OWNER = 'u-owner';
  const CIRCLE = 'c1';

  function build() {
    const trackerRows = [
      { id: 'cmp1', audienceId: CIRCLE },
      { id: 'cmp2', audienceId: CIRCLE },
    ];
    // Different ids from the tracker rows': sharing an id space here would make
    // a cascade that swept one list twice look identical to a correct one.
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

    // Passing a media comparison id to the tracker membership sweep would delete
    // nothing and strand the rows — invisible to a test that counts calls.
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
