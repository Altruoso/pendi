import { ConflictException, NotFoundException } from '@nestjs/common';
import { FocusService } from './focus.service';

/**
 * The live timer's state machine, against the REAL `deriveFocusNow` — the point
 * being that the service is judged on what it writes given what the row means
 * right now, not on a derivation this file re-implements.
 *
 * The invariants under test are the ones a person would notice breaking: a
 * second device cannot silently throw away a running timer, a stale writer is
 * told rather than applied, a double stop cannot file two sessions, a
 * four-minute stopwatch is not recorded as a pomodoro, and a forgotten timer is
 * offered back rather than deleted out from under its owner.
 */

const NOW = Date.parse('2026-08-10T10:00:00.000Z');

const running = (over: Record<string, unknown> = {}) => ({
  startedAt: '2026-08-10T09:00:00.000Z',
  workMin: 25,
  breakMin: 5,
  phase: 'work' as const,
  phaseStartedAt: '2026-08-10T09:50:00.000Z',
  // Ten minutes still to run at NOW.
  phaseEndsAt: '2026-08-10T10:10:00.000Z',
  completedIntervals: 2,
  version: 4,
  updatedAt: '2026-08-10T09:50:00.000Z',
  ...over,
});

const paused = (over: Record<string, unknown> = {}) =>
  running({
    phase: 'paused' as const,
    phaseEndsAt: undefined,
    pausedFrom: 'work' as const,
    pausedRemainingSec: 600,
    ...over,
  });

function build(
  over: {
    row?: unknown;
    created?: unknown;
    casResult?: unknown;
    stopResult?: unknown;
  } = {},
) {
  const row = over.row === undefined ? running() : over.row;
  const state = {
    get: jest.fn(async () => row),
    createFor: jest.fn(
      async (
        _userId: string,
        _session: Record<string, unknown>,
        _opts?: { replace?: boolean },
      ) =>
        over.created === undefined ? running({ version: 1 }) : over.created,
    ),
    casUpdate: jest.fn(
      async (
        _userId: string,
        _expected: number,
        _patch: Record<string, unknown>,
      ) =>
        over.casResult === undefined ? running({ version: 5 }) : over.casResult,
    ),
    stopAndRecord: jest.fn(
      async (
        _userId: string,
        _expected: number,
        _recorded: Record<string, unknown> | null,
      ) => (over.stopResult === undefined ? {} : over.stopResult),
    ),
    delete: jest.fn(async () => undefined),
  };
  const emitToUser = jest.fn();
  const svc = new FocusService(state as never, { emitToUser } as never);
  return { svc, state, emitToUser };
}

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
});
afterEach(() => {
  jest.useRealTimers();
});

const patchOf = (state: { casUpdate: jest.Mock }) =>
  state.casUpdate.mock.calls[0]?.[2] as Record<string, unknown>;

describe('reading the live timer', () => {
  it('returns null when nothing is running', async () => {
    const w = build({ row: null });
    expect(await w.svc.get('u1')).toBeNull();
  });

  it('hands back a STALE row rather than sweeping it', async () => {
    // Untouched for well over twelve hours: `deriveFocusNow` calls this stale,
    // and the answer is to offer to tidy up — not to delete a session the
    // person may have meant to finish. Pendi does not repair what it does not
    // own.
    const forgotten = running({
      phaseEndsAt: '2026-08-08T10:00:00.000Z',
      updatedAt: '2026-08-08T09:50:00.000Z',
    });
    const w = build({ row: forgotten });
    expect(await w.svc.get('u1')).toBe(forgotten);
    expect(w.state.delete).not.toHaveBeenCalled();
  });
});

describe('starting', () => {
  it('creates a fresh work phase and announces it', async () => {
    const w = build({ row: null });
    await w.svc.start('u1', {
      workMin: 25,
      breakMin: 5,
      replace: false,
    } as never);
    const [, session, opts] = w.state.createFor.mock.calls[0] as [
      string,
      Record<string, unknown>,
      { replace: boolean },
    ];
    expect(session).toMatchObject({
      phase: 'work',
      completedIntervals: 0,
      version: 1,
    });
    expect(Date.parse(session.phaseEndsAt as string) - NOW).toBe(25 * 60_000);
    expect(opts.replace).toBe(false);
    expect(w.emitToUser).toHaveBeenCalledWith('u1', { type: 'focus.changed' });
  });

  it('409s FOCUS_ALREADY_ACTIVE with the fresh state, rather than clobbering', async () => {
    const w = build({ created: null });
    await expect(
      w.svc.start('u1', { workMin: 25, breakMin: 5, replace: false } as never),
    ).rejects.toMatchObject({ status: 409 });
    try {
      await w.svc.start('u1', {
        workMin: 25,
        breakMin: 5,
        replace: false,
      } as never);
    } catch (e) {
      const body = (e as ConflictException).getResponse() as {
        code: string;
        state: unknown;
      };
      expect(body.code).toBe('FOCUS_ALREADY_ACTIVE');
      expect(body.state).toBeTruthy();
    }
  });

  it('replaces on request, and records nothing of what it replaced', async () => {
    const w = build();
    await w.svc.start('u1', {
      workMin: 50,
      breakMin: 10,
      replace: true,
    } as never);
    expect(w.state.createFor.mock.calls[0]?.[2]).toEqual({ replace: true });
    // Reset semantics: the standing timer is abandoned, never filed.
    expect(w.state.stopAndRecord).not.toHaveBeenCalled();
  });
});

describe('pausing and resuming', () => {
  it('holds the derived remainder and clears the deadline', async () => {
    const w = build();
    await w.svc.pause('u1', 4);
    const patch = patchOf(w.state);
    expect(patch).toMatchObject({
      phase: 'paused',
      pausedFrom: 'work',
      completedIntervals: 2,
    });
    // Ten minutes left at NOW, taken from the derivation and not the row.
    expect(patch.pausedRemainingSec).toBe(600);
    // Absence IS the meaning of paused — a null here becomes NONE in the write.
    expect(patch.phaseEndsAt).toBeNull();
    expect(w.state.casUpdate.mock.calls[0]?.[1]).toBe(4);
  });

  it('pauses at the phase a forgotten timer is REALLY in', async () => {
    // Ended its work phase 6 minutes ago with a 5-minute break: the derivation
    // says it is one minute into the next work interval, with the break's
    // interval earned.
    const w = build({
      row: running({
        phaseEndsAt: '2026-08-10T09:54:00.000Z',
        updatedAt: '2026-08-10T09:54:00.000Z',
      }),
    });
    await w.svc.pause('u1', 4);
    const patch = patchOf(w.state);
    expect(patch.pausedFrom).toBe('work');
    expect(patch.completedIntervals).toBe(3);
  });

  it('rebuilds the deadline from the held remainder on resume', async () => {
    const w = build({ row: paused() });
    await w.svc.resume('u1', 4);
    const patch = patchOf(w.state);
    expect(patch).toMatchObject({
      phase: 'work',
      pausedFrom: null,
      pausedRemainingSec: null,
    });
    expect(Date.parse(patch.phaseEndsAt as string) - NOW).toBe(600 * 1000);
  });

  it('makes no write when pausing something already paused', async () => {
    const w = build({ row: paused() });
    const out = await w.svc.pause('u1', 4);
    expect(w.state.casUpdate).not.toHaveBeenCalled();
    expect(out).toMatchObject({ phase: 'paused' });
  });

  it('still refuses a stale version on that no-op path', async () => {
    const w = build({ row: paused() });
    await expect(w.svc.pause('u1', 3)).rejects.toMatchObject({ status: 409 });
  });

  it('404s a pause when no timer is running', async () => {
    const w = build({ row: null });
    await expect(w.svc.pause('u1', 1)).rejects.toThrow(NotFoundException);
  });
});

describe('version skew', () => {
  it('409s FOCUS_VERSION_CONFLICT and carries the fresh state in the body', async () => {
    const w = build({ casResult: null });
    try {
      await w.svc.pause('u1', 1);
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ConflictException);
      const body = (e as ConflictException).getResponse() as {
        code: string;
        state: { version: number };
      };
      expect(body.code).toBe('FOCUS_VERSION_CONFLICT');
      // Re-read, so the body describes what the WINNER wrote.
      expect(body.state.version).toBe(4);
    }
  });

  it('emits nothing when a write loses the race', async () => {
    const w = build({ casResult: null });
    await w.svc.pause('u1', 1).catch(() => undefined);
    expect(w.emitToUser).not.toHaveBeenCalled();
  });
});

describe('retargeting', () => {
  it('passes an explicit null straight through as the clear', async () => {
    const w = build();
    await w.svc.update('u1', { version: 4, todoId: null } as never);
    expect(patchOf(w.state)).toEqual({ todoId: null });
  });

  it('never mentions a field the request omitted', async () => {
    const w = build();
    await w.svc.update('u1', { version: 4, todoId: 't9' } as never);
    const patch = patchOf(w.state);
    expect(patch).toEqual({ todoId: 't9' });
    expect(patch).not.toHaveProperty('blockUid');
  });
});

describe('stopping', () => {
  it('records a finish with completed intervals, shaped from the derivation', async () => {
    const w = build({
      stopResult: { recorded: { id: 'fs1', completedIntervals: 2 } },
    });
    const out = await w.svc.stop('u1', { version: 4, outcome: 'finish' });
    const recorded = w.state.stopAndRecord.mock.calls[0]?.[2] as {
      completedIntervals: number;
      startedAt: string;
      endedAt: string;
    };
    expect(recorded.completedIntervals).toBe(2);
    expect(recorded.startedAt).toBe('2026-08-10T09:00:00.000Z');
    expect(Date.parse(recorded.endedAt)).toBe(NOW);
    expect(out).toMatchObject({ recorded: { id: 'fs1' } });
  });

  it('records NOTHING for a finish with no completed interval', async () => {
    // A stopwatch stopped at four minutes is not a pomodoro; inventing one
    // would inflate every stat that reads these rows.
    const w = build({
      row: running({
        completedIntervals: 0,
        startedAt: '2026-08-10T09:56:00.000Z',
        phaseStartedAt: '2026-08-10T09:56:00.000Z',
        phaseEndsAt: '2026-08-10T10:21:00.000Z',
        updatedAt: '2026-08-10T09:56:00.000Z',
      }),
    });
    await w.svc.stop('u1', { version: 4, outcome: 'finish' });
    // Still the guarded delete, so an "empty" stop cannot slip past the CAS.
    expect(w.state.stopAndRecord).toHaveBeenCalledWith('u1', 4, null);
  });

  it('records nothing on an abandon, however much was completed', async () => {
    const w = build();
    await w.svc.stop('u1', { version: 4, outcome: 'abandon' });
    expect(w.state.stopAndRecord).toHaveBeenCalledWith('u1', 4, null);
  });

  it('turns the second of a double stop into a 409, not a second row', async () => {
    // The repository answers null when the version no longer exists — which is
    // exactly what a retried request holds. One stop, one session.
    const w = build({ stopResult: null });
    await expect(
      w.svc.stop('u1', { version: 4, outcome: 'finish' }),
    ).rejects.toMatchObject({ status: 409 });
    expect(w.emitToUser).not.toHaveBeenCalled();
  });

  it('404s a stop when nothing is running', async () => {
    const w = build({ row: null });
    await expect(
      w.svc.stop('u1', { version: 1, outcome: 'finish' }),
    ).rejects.toThrow(NotFoundException);
  });
});
