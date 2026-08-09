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
const WATCHER = 'u-watcher';
const INVITEE = 'u-invitee';

function build(
  members: ComparisonMemberRow[],
  opts: {
    friends?: Array<[string, string]>;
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
    { get: jest.fn(async () => null) } as never,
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
  it('nudges the other accepted members when a log lands', async () => {
    const w = build([row(LOGGER), row(WATCHER)], {
      friends: [[LOGGER, WATCHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toEqual([{ ids: [WATCHER], comparisonId: 'cmp1' }]);
  });

  it('leaves a pending invitee out — they consented to nothing yet', async () => {
    const w = build([row(LOGGER), row(INVITEE, { status: 'pending' })], {
      friends: [[LOGGER, INVITEE]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('stops reaching somebody once the friendship is gone', async () => {
    // Same rows, same accepted statuses — only the friendship is missing. An
    // "accepted" member row is not evidence the relationship still exists, and
    // even a bare refresh cue would tell them WHEN their ex-friend logged.
    const w = build([row(LOGGER), row(WATCHER)], { friends: [] });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('stays silent when the logger themselves has been unfriended', async () => {
    const w = build([row(LOGGER, { role: 'member' }), row(WATCHER)], {
      friends: [],
      comparison: { owner: WATCHER },
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted).toEqual([]);
  });

  it('never tells the person who just logged — their own client knows', async () => {
    const w = build([row(LOGGER), row(WATCHER)], {
      friends: [[LOGGER, WATCHER]],
    });
    w.svc.trackerChanged(LOGGER, `t-${LOGGER}`);
    await settle();
    expect(w.emitted.flatMap((e) => e.ids)).not.toContain(LOGGER);
  });

  it('ignores a tracker that feeds no comparison', async () => {
    const w = build([row(LOGGER), row(WATCHER)], {
      friends: [[LOGGER, WATCHER]],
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
