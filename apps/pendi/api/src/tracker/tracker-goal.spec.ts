import { TrackerService } from './tracker.service';

/**
 * "Absent leaves the goal, null removes it, a number replaces it" has to be
 * true at the SERVICE, not only in the type.
 *
 * `update()` destructures the request and spreads the rest into a MERGE patch.
 * That spread is where the rule is either honoured or quietly lost: a service
 * that filtered nulls out for tidiness, or that gated the patch on a
 * truthiness check, would turn every clear back into a no-op — and the type
 * would still compile, the repository test would still pass, and nobody would
 * find out until a group kept being shown a goal its owner had deleted.
 *
 * The three branches are asserted against what actually reaches the
 * repository, plus the fan-out, because clearing a goal is the LOUDEST of the
 * three for everybody else: the member stops being measured against their own
 * number, the comparison's shared default takes over wherever the units allow
 * it, and where it cannot the whole chart drops back to value mode — fraction
 * mode is all-or-nothing, so it is never one row that changes.
 */

const USER = 'u1';

function build() {
  const stored = {
    id: 't1',
    name: 'Water',
    source: 'manual',
    createdAt: '2026-08-01T00:00:00Z',
    data: { counts: {} },
  };
  const trackers = {
    get: jest.fn(async () => stored),
    listByUser: jest.fn(async () => [stored]),
    patch: jest.fn(async () => stored),
    setSignal: jest.fn(async () => stored),
    setData: jest.fn(async () => stored),
    remove: jest.fn(async () => undefined),
  };
  const trackerChanged = jest.fn();
  const svc = new TrackerService(
    trackers as never,
    {} as never,
    { record: jest.fn(async () => undefined) } as never,
    {} as never,
    { trackerChanged, participates: jest.fn(async () => true) } as never,
  );
  return { svc, trackers, trackerChanged };
}

/** The meta object handed to `TrackerRepository.patch`. */
const patched = (trackers: { patch: jest.Mock }) =>
  trackers.patch.mock.calls[0]?.[2] as Record<string, unknown> | undefined;

describe('TrackerService.update — clearing a daily goal', () => {
  it('never mentions target when the request does not', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { name: 'Hydration' });
    expect(patched(w.trackers)).not.toHaveProperty('target');
    // A rename says nothing about anybody's days or what they mean.
    expect(w.trackerChanged).not.toHaveBeenCalled();
  });

  it('passes an explicit null straight through as the clear', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { target: null });
    expect(patched(w.trackers)?.target).toBeNull();
  });

  it('patches on a null alone, so a clear is never mistaken for an empty edit', async () => {
    // `Object.keys(meta).length` is the gate. A truthiness gate here would
    // drop `{ target: null }` on the floor and return the tracker unchanged,
    // which looks exactly like a successful save.
    const w = build();
    await w.svc.update(USER, 't1', { target: null });
    expect(w.trackers.patch).toHaveBeenCalledTimes(1);
  });

  it('announces a cleared goal, which is the loudest of the three', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { target: null });
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('replaces the goal with a number', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { target: 12 });
    expect(patched(w.trackers)?.target).toBe(12);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('treats 0 as a goal of zero — stored, and announced like any other goal', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { target: 0 });
    expect(patched(w.trackers)?.target).toBe(0);
    // `meta.target !== undefined`, not truthiness: a goal of zero is a real
    // change to what every watcher's chart measures this member against.
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });
});
