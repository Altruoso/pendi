import { TrackerService } from './tracker.service';

/**
 * "Absent leaves the goal, null removes it, a number replaces it", asserted at
 * the SERVICE against what actually reaches the repository.
 *
 * A service that filtered nulls out for tidiness, or gated the patch on
 * truthiness, turns every clear into a no-op — and the type still compiles, the
 * repository test still passes, and nobody finds out until a group keeps being
 * shown a goal its owner deleted.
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
    // `Object.keys(meta).length` is the gate. A truthiness gate drops
    // `{ target: null }` on the floor and returns the tracker unchanged, which
    // looks exactly like a successful save.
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
