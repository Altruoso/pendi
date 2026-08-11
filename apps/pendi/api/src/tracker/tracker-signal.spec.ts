import { TrackerService } from './tracker.service';
import type { TrackerSignalSpec } from '@pendi/types';

/**
 * "Absent leaves the spec, null removes it, a spec replaces it" has to be true
 * at the SERVICE, not only in the type.
 *
 * `signal` does not travel with the rest of the meta. `update()` destructures it
 * out and sends it through {@link TrackerRepository.setSignal}, a whole-object
 * SET, because a spec is a nested object that MERGE would half-replace. That
 * separate route is where the rule is honoured or quietly lost — and the losing
 * version compiles, returns 200, and reports success while the tracker goes on
 * deriving from the signal its owner just walked away from.
 *
 * The gate is `signal !== undefined`. A truthiness gate there would swallow the
 * clear specifically (it is the only falsy value the field can hold) while
 * passing every replacement through, which is the exact failure that survived
 * unnoticed until now.
 *
 * The independence of `signal` and `source` is asserted here too, because it is
 * a decision and not an accident: the service must NOT infer a clear from
 * `source: 'manual'`. Inferring it would destroy a spec the caller never
 * mentioned, which is the one rule that makes every other field on the request
 * safe to leave out.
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

/** The spec handed to `TrackerRepository.setSignal`. */
const sent = (trackers: { setSignal: jest.Mock }) =>
  trackers.setSignal.mock.calls[0]?.[2] as TrackerSignalSpec | null | undefined;

/** The meta object handed to `TrackerRepository.patch`. */
const patched = (trackers: { patch: jest.Mock }) =>
  trackers.patch.mock.calls[0]?.[2] as Record<string, unknown> | undefined;

describe('TrackerService.update — the ambient signal', () => {
  it('never touches the spec when the request does not mention it', async () => {
    const w = build();
    await w.svc.update(USER, 't1', { name: 'Shows' });
    expect(w.trackers.setSignal).not.toHaveBeenCalled();
    // And the spec cannot arrive by the back door either: it is destructured
    // out, so no MERGE ever carries it.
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
    // `!== undefined` is the gate. Truthiness there would drop `{ signal: null }`
    // on the floor and return the tracker unchanged — which looks exactly like a
    // successful save, and leaves the tracker deriving from a signal its owner
    // has stopped choosing.
    const w = build();
    await w.svc.update(USER, 't1', { signal: null });
    expect(w.trackers.setSignal).toHaveBeenCalledTimes(1);
    // Nothing else in the request, so nothing else is written.
    expect(w.trackers.patch).not.toHaveBeenCalled();
  });

  it('announces a cleared spec, which rewrites every day the tracker showed', async () => {
    // A derived tracker's days are computed from the spec, so removing it does
    // not change one number — it empties the whole series for everybody reading
    // this member in a comparison.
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
    // The decision, asserted. A patch that says only "this is self-logged now"
    // says nothing about the spec, and a service that inferred the removal would
    // destroy data its caller never mentioned — breaking the rule ("an absent
    // key leaves the stored value alone") the whole family of nullable fields is
    // built on. A caller that wants both says both; the tracker editor does.
    const w = build();
    await w.svc.update(USER, 't1', { source: 'manual' });
    expect(w.trackers.setSignal).not.toHaveBeenCalled();
    expect(patched(w.trackers)?.source).toBe('manual');
  });

  it('does not touch the source just because the spec was cleared', async () => {
    // The other direction, and the reason the wire needs BOTH: a tracker can
    // stop deriving in two steps, and the intermediate state (derived, no spec)
    // simply derives an empty series rather than being rejected.
    const w = build();
    await w.svc.update(USER, 't1', { signal: null });
    expect(patched(w.trackers)).toBeUndefined();
  });

  it('lands both when the editor sends the whole gesture at once', async () => {
    // What switching a derived tracker to self-logged actually puts on the wire:
    // the new source through the MERGE, the removal through the SET, one save.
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
