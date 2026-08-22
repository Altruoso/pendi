import type { ComparisonMemberRow, TrackerComparisonRow } from '@pendi/data';
import { ComparisonFanoutService } from './comparison-fanout.service';

/**
 * Two properties that pull against each other: the fan-out must reach exactly
 * the people still entitled to the news, and it must never become a reason
 * somebody's glass of water did not get recorded.
 */

const LOGGER = 'u-logger';
/** The other PARTICIPANT. Not "watcher" — that is a wire term for a member who
 *  binds nothing, and this person is the opposite of one. */
const OTHER = 'u-other';
const INVITEE = 'u-invitee';
const WATCHER = 'u-watcher';

function build(
  members: ComparisonMemberRow[],
  opts: {
    friends?: Array<[string, string]>;
    blocks?: Array<[string, string]>;
    /** Only consulted when the comparison is circle-scoped. */
    circle?: string[];
    comparison?: Partial<TrackerComparisonRow>;
    listByTracker?: () => Promise<ComparisonMemberRow[]>;
  } = {},
) {
  const comparison: TrackerComparisonRow = {
    id: 'cmp1',
    owner: LOGGER,
    scope: 'friend',
    name: 'Water',
    createdAt: '2026-08-01T00:00:00Z',
    ...opts.comparison,
  };
  const accepted = new Set(
    (opts.friends ?? []).map(([a, b]) => [a, b].sort().join('~')),
  );
  const emitted: Array<{ ids: string[]; comparisonId: string }> = [];
  const realtime = {
    emitToUsers: jest.fn((ids: Iterable<string>, event) => {
      emitted.push({ ids: [...ids], comparisonId: event.comparisonId });
    }),
  };
  const svc = new ComparisonFanoutService(
    { byId: jest.fn(async () => comparison) } as never,
    {
      listByTracker:
        opts.listByTracker ??
        jest.fn(async (uid: string, tid: string) =>
          members.filter((m) => m.user === uid && m.tracker === tid),
        ),
      listByComparison: jest.fn(async () => members),
    } as never,
    {
      between: jest.fn(async (a: string, b: string) =>
        accepted.has([a, b].sort().join('~'))
          ? { requester: a, addressee: b, status: 'accepted' }
          : null,
      ),
    } as never,
    {
      get: jest.fn(async (_cid: string, uid: string) =>
        opts.circle?.includes(uid) ? { circle: 'c-1', user: uid } : null,
      ),
    } as never,
    {
      blockedEitherWayIds: jest.fn(async (userId: string) =>
        (opts.blocks ?? []).flatMap(([a, b]) =>
          a === userId ? [b] : b === userId ? [a] : [],
        ),
      ),
    } as never,
    realtime as never,
  );
  return { svc, emitted, realtime };
}

const row = (
  user: string,
  over: Partial<ComparisonMemberRow> = {},
): ComparisonMemberRow => ({
  comparison: 'cmp1',
  user,
  tracker: `t-${user}`,
  status: 'accepted',
  role: user === LOGGER ? 'owner' : 'member',
  joinedAt: '2026-08-01T00:00:00Z',
  ...over,
});

/** The fan-out is deliberately not awaited, so give it a tick to land. */
const settle = () => new Promise((r) => setImmediate(r));

describe('ComparisonFanoutService.trackerChanged', () => {
  it('nudges every accepted member when a log lands, the logger included', async () => {
    const w = build([row(LOGGER), row(OTHER)], {
      friends: [[LOGGER, OTHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toHaveLength(1);
    expect(w.emitted[0]?.comparisonId).toBe('cmp1');
    expect([...(w.emitted[0]?.ids ?? [])].sort()).toEqual(
      [LOGGER, OTHER].sort(),
    );
  });

  it('nudges the logger even when they are the only one in yet', async () => {
    // A pending invitee consented to nothing and hears nothing. The logger's own
    // chart still has to move: no other log is coming to refresh it for them.
    const w = build([row(LOGGER), row(INVITEE, { status: 'pending' })], {
      friends: [[LOGGER, INVITEE]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toEqual([{ ids: [LOGGER], comparisonId: 'cmp1' }]);
  });

  it('stops reaching somebody once the friendship is gone', async () => {
    // Same rows, same accepted statuses — only the friendship is missing. An
    // "accepted" member row is not evidence the relationship still exists, and
    // even a bare refresh cue tells them WHEN their ex-friend logged.
    const w = build([row(LOGGER), row(OTHER)], { friends: [] });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(OTHER);
    expect(w.emitted).toEqual([{ ids: [LOGGER], comparisonId: 'cmp1' }]);
  });

  it('stays silent when the logger themselves has been unfriended', async () => {
    const w = build([row(LOGGER, { role: 'member' }), row(OTHER)], {
      friends: [],
      comparison: { owner: OTHER },
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('stops reaching somebody the logger has blocked, circle or not', async () => {
    // A block severs the friendship, but circle scope keeps both members live,
    // and liveness alone would let the nudge through — telling the blocked party
    // exactly when the other one logged.
    const w = build([row(LOGGER), row(OTHER)], {
      comparison: { scope: 'circle', audienceId: 'c-1' },
      circle: [LOGGER, OTHER],
      blocks: [[LOGGER, OTHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(OTHER);
    expect(w.emitted).toEqual([{ ids: [LOGGER], comparisonId: 'cmp1' }]);

    // Control: same circle and rows, no block. Without it the assertion above
    // passes on a broken harness.
    const open = build([row(LOGGER), row(OTHER)], {
      comparison: { scope: 'circle', audienceId: 'c-1' },
      circle: [LOGGER, OTHER],
    });
    open.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(open.emitted.flatMap((e) => e.ids)).toContain(OTHER);
  });

  it('tells the person who just logged — their own client cannot recompute it', async () => {
    // A logging client knows its own TRACKER count, but not the comparison's
    // band, anyone's typical, or which points fall off-scale — all three are
    // fitted to every member's days at once.
    const w = build([row(LOGGER), row(OTHER)], {
      friends: [[LOGGER, OTHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).toContain(LOGGER);
  });

  it('nudges a watcher, who has no other way of finding out', async () => {
    // Keyed on who is IN the comparison, never on who contributes to it: a
    // watcher logs nothing, so they can never move the chart themselves and a
    // stale one stays stale until they think to reload. Nothing filters on
    // `kind`, and nothing should.
    const w = build(
      [row(LOGGER), row(WATCHER, { tracker: undefined, kind: 'watcher' })],
      { friends: [[LOGGER, WATCHER]] },
    );
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toHaveLength(1);
    expect([...(w.emitted[0]?.ids ?? [])].sort()).toEqual(
      [LOGGER, WATCHER].sort(),
    );
  });

  it('ignores a tracker that feeds no comparison', async () => {
    const w = build([row(LOGGER), row(OTHER)], {
      friends: [[LOGGER, OTHER]],
    });
    w.svc.trackerChanged(LOGGER, 't-unbound');
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('swallows its own failure rather than standing between a log and its write', async () => {
    const w = build([row(LOGGER)], {
      listByTracker: jest.fn(async () => {
        throw new Error('surreal is having a moment');
      }),
    });
    const unhandled = jest.fn();
    process.once('unhandledRejection', unhandled);
    // Synchronous by signature: the caller cannot await it even by accident.
    expect(() => w.svc.trackerChanged(LOGGER, `t-${LOGGER}`)).not.toThrow();
    await settle();
    await settle();
    expect(unhandled).not.toHaveBeenCalled();
    expect(w.emitted).toEqual([]);
    process.off('unhandledRejection', unhandled);
  });
});
