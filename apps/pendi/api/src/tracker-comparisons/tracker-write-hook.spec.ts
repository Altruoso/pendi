import { TrackerService } from '../tracker/tracker.service';

/**
 * Which tracker writes announce themselves to the comparisons they feed.
 *
 * This is the "find them all" test: a write path that changes what a member's
 * series says and forgets to announce it leaves every other member looking at a
 * chart that is quietly wrong until they reload. Each case below names a path
 * and says why it counts — including the three that are easy to miss
 * (re-pointing a derived tracker's SIGNAL rewrites its whole series, a mark
 * names a system rather than a tracker, and a bare META patch to `unit` or
 * `target` touches no day at all while changing what every watcher's chart
 * measures this member against) and the one that must NOT fire.
 */

const USER = 'u1';

function build(
  over: {
    tracker?: Record<string, unknown>;
    trackers?: Array<Record<string, unknown>>;
    participates?: boolean;
    trackerChanged?: jest.Mock;
  } = {},
) {
  const tracker = over.tracker ?? {
    id: 't1',
    name: 'Water',
    source: 'manual',
    createdAt: '2026-08-01T00:00:00Z',
    data: { counts: {} },
  };
  const trackers = {
    get: jest.fn(async () => tracker),
    listByUser: jest.fn(async () => over.trackers ?? [tracker]),
    patch: jest.fn(async () => tracker),
    setSignal: jest.fn(async () => tracker),
    setData: jest.fn(async () => tracker),
    remove: jest.fn(async () => undefined),
  };
  const counters = { record: jest.fn(async () => undefined) };
  const trackerChanged = over.trackerChanged ?? jest.fn();
  const comparisons = {
    trackerChanged,
    participates: jest.fn(async () => over.participates ?? true),
  };
  const svc = new TrackerService(
    trackers as never,
    {} as never,
    counters as never,
    {} as never,
    comparisons as never,
  );
  return { svc, trackers, counters, comparisons, trackerChanged };
}

/** The mark path announces off the write, so give it a tick. */
const settle = () => new Promise((r) => setImmediate(r));

describe('tracker writes announcing to comparisons', () => {
  it('announces a new series', async () => {
    const w = build();
    await w.svc.update(USER, 't1', {
      data: { counts: { '2026-08-01': 3 } },
    } as never);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('announces a re-pointed signal, which rewrites every day at once', async () => {
    const w = build();
    await w.svc.update(USER, 't1', {
      signal: { system: 'rhythm', metric: 'done', aggregate: 'sum' },
    } as never);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('announces a moved goal, which is the denominator every watcher draws them against', async () => {
    // The quiet one this design created. A comparison resolves each member's
    // completion criterion from the tracker they bound, so editing the goal
    // here — from the ordinary tracker form, which has no comparison anywhere
    // in it — changes what everybody else's chart draws this person against,
    // and can take the whole chart from raw values to fractions of each
    // person's own day. Not one number moved, and every open chart is wrong.
    const w = build();
    await w.svc.update(USER, 't1', { target: 12 } as never);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('announces a changed unit, which decides whether the shared goal applies at all', async () => {
    // A tracker that names a different unit from the comparison's gets no
    // fallback to the shared target, so a unit edit can take a member's goal
    // away — and with it, everybody's axis.
    const w = build();
    await w.svc.update(USER, 't1', { unit: 'litres' } as never);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('stays quiet for an edit that changes neither the numbers nor what they mean', async () => {
    const w = build();
    // Renaming or recolouring your own tracker says nothing about your days and
    // nothing about what they are measured against, and a nudge here would make
    // every rename look like a log to everybody watching. Asserted with the
    // meta fields that do NOT count, so "announce on any meta patch" fails it.
    await w.svc.update(USER, 't1', {
      name: 'Hydration',
      emoji: '💧',
      color: 'connection',
    } as never);
    expect(w.trackerChanged).not.toHaveBeenCalled();
  });

  it('announces an external ingest', async () => {
    const w = build();
    await w.svc.ingest(USER, 't1', {
      mode: 'merge',
      entries: [{ date: '2026-08-01', value: 5 }],
    } as never);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('announces a deleted tracker, whose series has just gone', async () => {
    const w = build();
    await w.svc.remove(USER, 't1');
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('resolves a mark onto the derived trackers that read that system', async () => {
    const w = build({
      trackers: [
        {
          id: 't-gym',
          source: 'derived',
          signal: {
            system: 'commitment',
            metric: 'attended',
            aggregate: 'sum',
          },
        },
        {
          id: 't-reading',
          source: 'derived',
          signal: { system: 'media', metric: 'watched', aggregate: 'sum' },
        },
        { id: 't-manual', source: 'manual', data: { counts: {} } },
      ],
    });
    // A mark names a SYSTEM; only the trackers reading it changed.
    await w.svc.mark(USER, 'commitment', 'c1', '2026-08-01', 1);
    await settle();
    expect(w.trackerChanged).toHaveBeenCalledTimes(1);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't-gym');
  });

  it('does not read a tracker list for somebody who is in no comparison', async () => {
    const w = build({ participates: false });
    await w.svc.mark(USER, 'commitment', 'c1', undefined, undefined);
    await settle();
    expect(w.trackers.listByUser).not.toHaveBeenCalled();
    expect(w.trackerChanged).not.toHaveBeenCalled();
  });

  it('records the mark even when the announcement cannot be worked out', async () => {
    const w = build({
      trackerChanged: jest.fn(() => {
        throw new Error('nope');
      }),
    });
    await expect(
      w.svc.mark(USER, 'commitment', 'c1', undefined, undefined),
    ).resolves.toBeUndefined();
    await settle();
    // The log is what matters; the courtesy nudge is not allowed to cost it.
    expect(w.counters.record).toHaveBeenCalled();
  });
});
