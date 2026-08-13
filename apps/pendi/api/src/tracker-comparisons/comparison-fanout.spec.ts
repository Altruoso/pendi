import type { ComparisonMemberRow, TrackerComparisonRow } from '@pendi/data';
import { ComparisonFanoutService } from './comparison-fanout.service';

/**
 * The live-update fan-out that runs on the LOG WRITE path.
 *
 * Two things are being pinned here and they pull against each other. It must
 * reach exactly the people entitled to the news — accepted, and still in the
 * relationship the comparison was granted under — and it must never, under any
 * failure, become a reason somebody's glass of water did not get recorded.
 */

const LOGGER = 'u-logger';
/** The other PARTICIPANT — `row()` binds them a tracker. Deliberately not named
 *  "watcher": that is now a wire term for a member who binds nothing
 *  (`ComparisonMemberKind`), and this person is the opposite of one. */
const OTHER = 'u-other';
const INVITEE = 'u-invitee';
/** A member who accepted an invitation to WATCH: `kind: 'watcher'`, nothing
 *  bound, no series of their own — and entitled to hear the chart move. */
const WATCHER = 'u-watcher';

function build(
  members: ComparisonMemberRow[],
  opts: {
    friends?: Array<[string, string]>;
    blocks?: Array<[string, string]>;
    /** Who is in the circle, when the comparison is circle-scoped. */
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
    // A pending invitee still consented to nothing and hears nothing. But the
    // logger's own chart has to move: nobody else's log is coming to refresh it
    // for them, and a comparison waiting on its first acceptance is exactly when
    // somebody sits watching their own line.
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
    // even a bare refresh cue would tell them WHEN their ex-friend logged.
    const w = build([row(LOGGER), row(OTHER)], { friends: [] });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    // The ex-friend hears nothing. The logger still does — a dormant comparison
    // is still THEIRS to look at, and their own line has to move in it.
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
    // The friendship is gone (a block severs it) but this is a CIRCLE-scope
    // comparison, so both are still live and liveness alone would let the nudge
    // through — telling the blocked party exactly when the other one logged.
    const w = build([row(LOGGER), row(OTHER)], {
      comparison: { scope: 'circle', audienceId: 'c-1' },
      // Both remain in the circle; only the block stands between them.
      circle: [LOGGER, OTHER],
      blocks: [[LOGGER, OTHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    // The blocked party hears nothing; the logger's own chart still moves.
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(OTHER);
    expect(w.emitted).toEqual([{ ids: [LOGGER], comparisonId: 'cmp1' }]);

    // Control: same circle, same rows, no block — the nudge does reach the other
    // person, so the assertion above is the block doing the work and not the
    // harness.
    const open = build([row(LOGGER), row(OTHER)], {
      comparison: { scope: 'circle', audienceId: 'c-1' },
      circle: [LOGGER, OTHER],
    });
    open.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(open.emitted.flatMap((e) => e.ids)).toContain(OTHER);
  });

  it('tells the person who just logged — their own client cannot recompute it', async () => {
    // The inverse of this assertion shipped first, on the reasoning that a
    // logging client already knows what it wrote. It knows its own TRACKER
    // count; it cannot know the comparison's band, anyone's typical, or which
    // points fall off-scale, because all three are fitted to every member's days
    // at once. Without this the logger watched everybody's line move but their
    // own, until they reloaded.
    const w = build([row(LOGGER), row(OTHER)], {
      friends: [[LOGGER, OTHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).toContain(LOGGER);
  });

  it('nudges a watcher, who has no other way of finding out', async () => {
    // The fan-out is keyed on WHO IS IN THE COMPARISON, not on who contributes
    // to it — every accepted, live, visible member hears that the chart moved.
    // A watcher needs that more than anybody: they log nothing, so they can
    // never move the chart themselves, and a stale one is a stale one until
    // they think to reload. Nothing here filters on `kind`, and nothing should.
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
