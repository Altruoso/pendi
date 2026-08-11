import { describe, expect, it } from 'vitest';
import { deriveFocusNow, type LiveFocusSession } from '@pendi/types';
import {
	attachedSession,
	pausedSession,
	recordedFromSession,
	resumedSession,
	startedSession
} from './focus-transitions.js';

/**
 * The four actions, checked against the ONE derivation every surface shares.
 *
 * The interesting property throughout is that a transition folds in whatever
 * rolled by unattended: these functions run on a laptop that was asleep and on a
 * phone opened an hour later, and neither is allowed to lose an interval or
 * invent one.
 */

const T0 = Date.parse('2026-08-11T09:00:00.000Z');
const MIN = 60_000;

function running(over: Partial<LiveFocusSession> = {}): LiveFocusSession {
	return {
		startedAt: new Date(T0).toISOString(),
		workMin: 25,
		breakMin: 5,
		phase: 'work',
		phaseStartedAt: new Date(T0).toISOString(),
		phaseEndsAt: new Date(T0 + 25 * MIN).toISOString(),
		completedIntervals: 0,
		version: 3,
		updatedAt: new Date(T0).toISOString(),
		...over
	};
}

describe('startedSession', () => {
	it('opens a work phase that ends one work length out', () => {
		const s = startedSession({ workMin: 50, breakMin: 10 }, T0);
		expect(s.phase).toBe('work');
		expect(s.phaseEndsAt).toBe(new Date(T0 + 50 * MIN).toISOString());
		expect(s.completedIntervals).toBe(0);
		expect(deriveFocusNow(s, T0).remainingSec).toBe(50 * 60);
	});

	it('carries a to-do only when there is one (absent, never undefined-valued)', () => {
		expect('todoId' in startedSession({ workMin: 25, breakMin: 5 }, T0)).toBe(false);
		expect(startedSession({ workMin: 25, breakMin: 5, todoId: 't1' }, T0).todoId).toBe('t1');
	});
});

describe('pausedSession', () => {
	it('holds the remainder and omits phaseEndsAt (absent ⟺ paused)', () => {
		const s = pausedSession(running(), T0 + 10 * MIN);
		expect(s.phase).toBe('paused');
		expect('phaseEndsAt' in s).toBe(false);
		expect(s.pausedFrom).toBe('work');
		expect(s.pausedRemainingSec).toBe(15 * 60);
		expect(deriveFocusNow(s, T0 + 99 * MIN).remainingSec).toBe(15 * 60);
	});

	it('banks an interval that rolled by while nobody was looking', () => {
		// 30 minutes into a 25/5: the work phase finished and the break is running.
		const s = pausedSession(running(), T0 + 27 * MIN);
		expect(s.pausedFrom).toBe('break');
		expect(s.completedIntervals).toBe(1);
		expect(s.pausedRemainingSec).toBe(3 * 60);
	});

	it('is a no-op on an already-paused row, so a double tap holds its place', () => {
		const once = pausedSession(running(), T0 + 10 * MIN);
		expect(pausedSession(once, T0 + 40 * MIN)).toBe(once);
	});

	it('bumps the version so the optimistic row reads as newer', () => {
		expect(pausedSession(running({ version: 7 }), T0).version).toBe(8);
	});
});

describe('resumedSession', () => {
	it('rebuilds the deadline from the held remainder', () => {
		const held = pausedSession(running(), T0 + 10 * MIN);
		const back = resumedSession(held, T0 + 60 * MIN);
		expect(back.phase).toBe('work');
		expect(back.phaseEndsAt).toBe(new Date(T0 + 75 * MIN).toISOString());
		expect(deriveFocusNow(back, T0 + 60 * MIN).remainingSec).toBe(15 * 60);
	});

	it('resumes into the phase the pause interrupted', () => {
		const held = pausedSession(running(), T0 + 27 * MIN);
		expect(resumedSession(held, T0 + 100 * MIN).phase).toBe('break');
	});

	it('leaves a running row alone — there is nothing to resume', () => {
		const r = running();
		expect(resumedSession(r, T0 + MIN)).toBe(r);
	});

	it('survives a pause/resume round trip without losing time', () => {
		const held = pausedSession(running(), T0 + 10 * MIN);
		const back = resumedSession(held, T0 + 90 * MIN);
		// Ten minutes were spent, fifteen remain — the eighty minutes paused cost
		// nothing, which is the entire point of a pause.
		expect(deriveFocusNow(back, T0 + 90 * MIN).remainingSec).toBe(15 * 60);
	});
});

describe('attachedSession', () => {
	it('sets, replaces and (with null) REMOVES the to-do', () => {
		const withTodo = attachedSession(running(), 't1', T0);
		expect(withTodo.todoId).toBe('t1');
		expect(attachedSession(withTodo, 't2', T0).todoId).toBe('t2');
		expect('todoId' in attachedSession(withTodo, null, T0)).toBe(false);
	});
});

describe('recordedFromSession', () => {
	it('records nothing when no interval was completed', () => {
		// A stopwatch stopped at four minutes is not a pomodoro.
		expect(recordedFromSession(running(), T0 + 4 * MIN)).toBeNull();
	});

	it('records the intervals actually earned, including rolled-forward ones', () => {
		const rec = recordedFromSession(running(), T0 + 65 * MIN);
		// 25 work + 5 break + 25 work = 55min → two work phases finished.
		expect(rec?.completedIntervals).toBe(2);
		expect(rec?.startedAt).toBe(new Date(T0).toISOString());
		expect(rec?.endedAt).toBe(new Date(T0 + 65 * MIN).toISOString());
	});
});
