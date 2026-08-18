import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TrackerService } from './tracker.service';

/**
 * The tap: `POST /tracker/:id/log`. Three things are pinned — which day it
 * lands on, how each of the repository's two refusals reaches the caller, and
 * that a logged day reaches the comparison audiences exactly as a form edit
 * does. That last one is the quiet one: a bot log that skipped the fan-out
 * would leave everybody else's chart stale with no error anywhere.
 */

const USER = 'u1';
const NOW = Date.parse('2026-08-10T22:30:00.000Z');

function build(outcome: unknown = { date: '2026-08-10', value: 4 }) {
  const trackers = {
    logDelta: jest.fn(
      async (
        _userId: string,
        _trackerId: string,
        _date: string,
        _delta: number,
      ) => outcome,
    ),
  };
  const trackerChanged = jest.fn();
  const svc = new TrackerService(
    trackers as never,
    {} as never,
    {} as never,
    {} as never,
    { trackerChanged, participates: jest.fn(async () => true) } as never,
  );
  return { svc, trackers, trackerChanged };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});
afterEach(() => {
  jest.useRealTimers();
});

const dayOf = (trackers: { logDelta: jest.Mock }) =>
  trackers.logDelta.mock.calls[0]?.[2] as string;

describe('which day a tap lands on', () => {
  it('uses the date the caller named, ignoring tz entirely', async () => {
    const w = build({ date: '2026-07-01', value: 1 });
    await w.svc.log(USER, 't1', { delta: 1, date: '2026-07-01', tz: -330 });
    expect(dayOf(w.trackers)).toBe('2026-07-01');
  });

  it('buckets to the caller’s local day when no date is named', async () => {
    // 22:30 UTC with tz -330 (Asia/Kolkata, east of UTC) is 04:00 on the 11th
    // where the person is standing — a tap at 4am belongs to their day, not the
    // server's.
    const w = build({ date: '2026-08-11', value: 1 });
    await w.svc.log(USER, 't1', { delta: 1, tz: -330 });
    expect(dayOf(w.trackers)).toBe('2026-08-11');
  });

  it('reads a positive offset as WEST of UTC', async () => {
    // tz +240 (America/New_York) puts 22:30 UTC at 18:30 on the 10th.
    const w = build({ date: '2026-08-10', value: 1 });
    await w.svc.log(USER, 't1', { delta: 1, tz: 240 });
    expect(dayOf(w.trackers)).toBe('2026-08-10');
  });

  it('falls back to UTC when the caller offers no offset', async () => {
    const w = build();
    await w.svc.log(USER, 't1', { delta: 1 });
    expect(dayOf(w.trackers)).toBe('2026-08-10');
  });
});

describe('what comes back', () => {
  it('returns the server’s value, not the caller’s guess', async () => {
    const w = build({ date: '2026-08-10', value: 4 });
    expect(await w.svc.log(USER, 't1', { delta: 1 })).toEqual({
      date: '2026-08-10',
      value: 4,
    });
  });

  it('passes a negative delta through as the undo it is', async () => {
    const w = build({ date: '2026-08-10', value: 0 });
    await w.svc.log(USER, 't1', { delta: -1 });
    expect(w.trackers.logDelta.mock.calls[0]?.[3]).toBe(-1);
  });

  it('404s a tracker this user does not have', async () => {
    const w = build('not-found');
    await expect(w.svc.log(USER, 't1', { delta: 1 })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('explains a derived tracker rather than just refusing it', async () => {
    const w = build('not-manual');
    await expect(w.svc.log(USER, 't1', { delta: 1 })).rejects.toThrow(
      BadRequestException,
    );
    await expect(w.svc.log(USER, 't1', { delta: 1 })).rejects.toThrow(
      /derived from your activity/,
    );
  });
});

describe('the comparison fan-out', () => {
  it('fires on a successful log, exactly as a form edit does', async () => {
    const w = build();
    await w.svc.log(USER, 't1', { delta: 1 });
    expect(w.trackerChanged).toHaveBeenCalledWith(USER, 't1');
  });

  it('stays silent when nothing was written', async () => {
    for (const refusal of ['not-found', 'not-manual']) {
      const w = build(refusal);
      await w.svc.log(USER, 't1', { delta: 1 }).catch(() => undefined);
      expect(w.trackerChanged).not.toHaveBeenCalled();
    }
  });
});
