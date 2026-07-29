import type { DayOverride } from '@pendi/types';
import { PlansService } from './plans.service';

// Imported calendar anchors (`extcal-…`) exist ONLY as in-memory `add`
// overrides. Two rules follow, and both are load-bearing for the .ics echo
// contract, so they are pinned here rather than trusted to review:
//
//  1. An `add` for such a uid is never persisted — the client sends `add` for
//     anything non-recurring, and storing it would render the meeting twice
//     forever AND publish it back out of Pendi's own feed.
//  2. "Take it off my day" cannot be a row delete (there is no row): it must be
//     an `exclude`, the only signal `externalEventOverrides` reads.

const EXT_UID = 'extcal-src1-e1';

function serviceWith(rows: DayOverride[]) {
  const store = [...rows];
  const overrides = {
    byDate: jest.fn(async () => store),
    upsert: jest.fn(async (_u: string, o: DayOverride) => {
      const i = store.findIndex((x) => x.uid === o.uid);
      if (i === -1) store.push(o);
      else store[i] = o;
    }),
    remove: jest.fn(async (_u: string, _d: string, uid: string) => {
      const i = store.findIndex((x) => x.uid === uid);
      if (i !== -1) store.splice(i, 1);
    }),
  };
  // Positional construction: only the override repository and the two
  // notifiers are exercised by these paths.
  const deps: unknown[] = new Array(19).fill(undefined);
  deps[4] = overrides;
  deps[16] = { availabilityChanged: jest.fn() };
  deps[17] = { dayChanged: jest.fn() };
  const service = new (
    PlansService as unknown as new (
      ...args: unknown[]
    ) => PlansService
  )(...deps);
  return { service, overrides, store };
}

describe('applyOverride — imported calendar anchors', () => {
  it('stores a this-day edit of an imported anchor as a modify, never an add', async () => {
    const { service, store } = serviceWith([]);
    const saved = await service.applyOverride('u1', {
      date: '2026-06-10',
      uid: EXT_UID,
      op: 'add',
      patch: { startLocal: '15:30', durationMin: 30 },
    });
    expect(saved.op).toBe('modify');
    expect(store).toHaveLength(1);
    expect(store[0].op).toBe('modify');
  });

  it('leaves a normal one-off add alone', async () => {
    const { service, store } = serviceWith([]);
    const saved = await service.applyOverride('u1', {
      date: '2026-06-10',
      uid: 'coffee-with-sam',
      op: 'add',
      patch: { title: 'Coffee', startLocal: '15:30' },
    });
    expect(saved.op).toBe('add');
    expect(store[0].op).toBe('add');
  });

  it('an edit after a removal replaces the exclude, putting the anchor back', async () => {
    const { service, store } = serviceWith([
      {
        id: `2026-06-10:${EXT_UID}`,
        date: '2026-06-10',
        uid: EXT_UID,
        op: 'exclude',
        source: 'user',
        createdAt: new Date(0).toISOString(),
      },
    ]);
    await service.applyOverride('u1', {
      date: '2026-06-10',
      uid: EXT_UID,
      op: 'add',
      patch: { startLocal: '16:00' },
    });
    expect(store).toHaveLength(1);
    expect(store[0].op).toBe('modify');
    expect(store[0].patch?.startLocal).toBe('16:00');
  });
});

describe('removeOverride — imported calendar anchors', () => {
  it('writes an exclude instead of deleting a row that never existed', async () => {
    const { service, overrides, store } = serviceWith([]);
    await service.removeOverride('u1', '2026-06-10', EXT_UID);
    expect(overrides.remove).not.toHaveBeenCalled();
    expect(store).toEqual([expect.objectContaining({ op: 'exclude' })]);
  });

  it('replaces a user edit of the anchor with the exclude', async () => {
    const { service, store } = serviceWith([
      {
        id: `2026-06-10:${EXT_UID}`,
        date: '2026-06-10',
        uid: EXT_UID,
        op: 'modify',
        patch: { startLocal: '16:00' },
        source: 'user',
        createdAt: new Date(0).toISOString(),
      },
    ]);
    await service.removeOverride('u1', '2026-06-10', EXT_UID);
    expect(store).toHaveLength(1);
    expect(store[0].op).toBe('exclude');
  });

  it('still deletes the row for an ordinary uid', async () => {
    const { service, overrides } = serviceWith([]);
    await service.removeOverride('u1', '2026-06-10', 'coffee-with-sam');
    expect(overrides.remove).toHaveBeenCalled();
  });
});

describe('removeOverride — undoing the hide on an imported anchor', () => {
  // An imported event has no stored row to delete; hiding it can only be
  // recorded as an `exclude`. That made the route look one-way, so the Undo on
  // "Hidden from this day" re-upserted the same exclude, appeared to work, and
  // changed nothing — with no other un-hide path in the product.
  const excluded = (): DayOverride[] => [
    {
      id: `2026-06-10:${EXT_UID}`,
      date: '2026-06-10',
      uid: EXT_UID,
      op: 'exclude',
      source: 'user',
      createdAt: new Date(0).toISOString(),
    },
  ];

  it('removes the exclusion when the block is already hidden', async () => {
    const { service, overrides, store } = serviceWith(excluded());
    await service.removeOverride('u1', '2026-06-10', EXT_UID);
    expect(overrides.remove).toHaveBeenCalled();
    expect(store).toEqual([]);
  });

  it('round-trips: hide, undo, and the day is back where it started', async () => {
    const { service, store } = serviceWith([]);
    await service.removeOverride('u1', '2026-06-10', EXT_UID);
    expect(store.map((o) => o.op)).toEqual(['exclude']);
    await service.removeOverride('u1', '2026-06-10', EXT_UID);
    expect(store).toEqual([]);
  });

  it("does not confuse another day's exclusion for this one", async () => {
    // `byDate` is already scoped, but the uid match must not be the only test —
    // an exclusion on a different date must never count as "already hidden".
    const { service, store } = serviceWith([]);
    await service.removeOverride('u1', '2026-06-11', EXT_UID);
    expect(store.map((o) => o.op)).toEqual(['exclude']);
  });
});
