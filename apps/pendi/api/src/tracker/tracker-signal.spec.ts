import { TrackerService } from './tracker.service';
import type { TrackerSignalSpec } from '@pendi/types';

/**
 * "Absent leaves the spec, null removes it, a spec replaces it", true at the
 * SERVICE and not only in the type.
 *
 * `signal` travels apart from the rest of the meta: `update()` destructures it
 * out to `setSignal`, a whole-object SET, because MERGE would half-replace a
 * nested object. The gate on that route is `signal !== undefined`, and a
 * truthiness gate would swallow the CLEAR alone — the only falsy value the field
 * can hold — while letting every replacement through, returning 200 for a
 * tracker still deriving from the signal its owner walked away from.
 */

const USER = 'u1';

const SPEC: TrackerSignalSpec = {
  system: 'media',
  metric: 'episodes',
  aggregate: 'sum',
};

function build() {
  const stored = {
    id: 't1',
    name: 'Anime',
    source: 'derived',
    signal: SPEC,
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

const sent = (trackers: { setSignal: jest.Mock }) =>
  trackers.setSignal.mock.calls[0]?.[2] as TrackerSignalSpec | null | undefined;

const patched = (trackers: { patch: jest.Mock }) =>
  trackers.patch.mock.calls[0]?.[2] as Record<string, unknown> | undefined;

describe('TrackerService.update — the ambient signal', () => {
  it('never touches the spec when the request does not mention it', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { name: 'Shows' });
    expect(w.trackers.setSignal).not.toHaveBeenCalled();
    // Nor by the back door: destructured out, so no MERGE ever carries it.
    expect(patched(w.trackers)).not.toHaveProperty('signal');
    expect(w.trackerChanged).not.toHaveBeenCalled();
  });

  it('passes an explicit null straight through as the clear', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { signal: null });
    expect(w.trackers.setSignal).toHaveBeenCalledTimes(1);
    expect(sent(w.trackers)).toBeNull();
  });

  it('writes on a null alone, so a clear is never mistaken for an empty edit', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { signal: null });
    expect(w.trackers.setSignal).toHaveBeenCalledTimes(1);
    expect(w.trackers.patch).not.toHaveBeenCalled();
  });

  it('announces a cleared spec, which rewrites every day the tracker showed', async () => {
    // A derived tracker's days are computed from the spec, so removing it does
    // not change one number — it empties the series for everybody reading this
    // member in a comparison.
    const w = build();
    await w.svc.update(USER, 't1', { signal: null });
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('replaces the spec with a new one', async () => {
    const w = build();
    const next: TrackerSignalSpec = {
      system: 'messages',
      metric: 'sent',
      aggregate: 'sum',
    };
    await w.svc.update(USER, 't1', { signal: next });
    expect(sent(w.trackers)).toEqual(next);
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });
});

describe('TrackerService.update — signal and source are independent', () => {
  it('does not clear the spec just because the source flipped to manual', async () => {
    // Inferring the removal would destroy data the caller never mentioned,
    // breaking the "an absent key leaves the stored value alone" rule the whole
    // family of nullable fields rests on. A caller wanting both says both.
    const w = build();
    await w.svc.update(USER, 't1', { source: 'manual' });
    expect(w.trackers.setSignal).not.toHaveBeenCalled();
    expect(patched(w.trackers)?.source).toBe('manual');
  });

  it('does not touch the source just because the spec was cleared', async () => {
    // A tracker can stop deriving in two steps, and the intermediate state
    // (derived, no spec) derives an empty series rather than being rejected.
    const w = build();
    await w.svc.update(USER, 't1', { signal: null });
    expect(patched(w.trackers)).toBeUndefined();
  });

  it('lands both when the editor sends the whole gesture at once', async () => {
    // The new source through the MERGE, the removal through the SET, one save.
    const w = build();
    await w.svc.update(USER, 't1', {
      source: 'manual',
      signal: null,
      unit: 'episodes',
    });
    expect(patched(w.trackers)).toMatchObject({
      source: 'manual',
      unit: 'episodes',
    });
    expect(patched(w.trackers)).not.toHaveProperty('signal');
    expect(sent(w.trackers)).toBeNull();
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });
});
