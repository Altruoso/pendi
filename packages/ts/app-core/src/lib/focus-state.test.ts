import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveFocusSession } from '@pendi/types';

/**
 * The live-timer store, at the seams where a cached row meets a server that has
 * moved on without it.
 *
 * `focus-transitions.test.ts` covers what an action MEANS; this file covers
 * whether the store ends up drawing the truth — which is the half that used to
 * be impossible, because the timer was a countdown inside one component and
 * there was no other truth to be wrong about.
 *
 * Two accommodations, both stated rather than hidden (the `todos-data.test.ts`
 * pattern). `vitest.config.ts` is deliberately plugin-free — no `$app`, no
 * component mounting — so `$state` is stubbed to the identity before the module
 * loads and the singleton modules it pulls in are mocked. That leaves a plain
 * class whose fields are plain values, which is exactly the subject. Fake timers
 * drive both the 1-second derivation clock and the promise flushing.
 */
const h = vi.hoisted(() => {
	(globalThis as Record<string, unknown>).$state = <T>(v: T): T => v;
	return {
		getLiveFocus: vi.fn<() => Promise<LiveFocusSession | null>>(async () => null),
		startFocus: vi.fn<(i: unknown) => Promise<LiveFocusSession>>(),
		pauseFocus: vi.fn<(v: number) => Promise<LiveFocusSession>>(),
		resumeFocus: vi.fn<(v: number) => Promise<LiveFocusSession>>(),
		stopFocus: vi.fn<(i: unknown) => Promise<{ recorded?: unknown }>>(async () => ({})),
		recordFocus: vi.fn<(i: unknown) => Promise<unknown>>(async () => ({})),
		toastPlain: vi.fn<(m: string) => void>(),
		toastSuccess: vi.fn<(m: string) => void>()
	};
});

/**
 * Both error classes are declared HERE and injected through the mocks.
 *
 * That is not tidiness, it is the only thing that works: each test re-imports
 * the store through `vi.resetModules()`, which hands it a fresh copy of every
 * module it depends on — including a fresh `PendiApiError` class object. An
 * error built from a top-level import would fail `instanceof` against the class
 * the store actually holds, and every 409 branch would silently take the
 * "unexplained failure" path while the test looked like it was exercising the
 * conflict. Pinning the classes here keeps one identity on both sides.
 */
class ServerRequiredError extends Error {
	constructor(feature: string) {
		super(`${feature} needs a server connection`);
		this.name = 'ServerRequiredError';
	}
}

class PendiApiError extends Error {
	readonly status: number;
	readonly code?: string;
	readonly detail?: string;
	constructor(status: number, message: string, opts: { code?: string; detail?: string } = {}) {
		super(message);
		this.name = 'PendiApiError';
		this.status = status;
		this.code = opts.code;
		this.detail = opts.detail;
	}
}

vi.mock('@pendi/client', () => ({ PendiApiError }));

vi.mock('./api.js', () => ({
	ServerRequiredError,
	api: {
		getLiveFocus: () => h.getLiveFocus(),
		startFocus: (i: unknown) => h.startFocus(i),
		pauseFocus: (v: number) => h.pauseFocus(v),
		resumeFocus: (v: number) => h.resumeFocus(v),
		stopFocus: (i: unknown) => h.stopFocus(i),
		recordFocus: (i: unknown) => h.recordFocus(i)
	}
}));
vi.mock('./live.js', () => ({
	onLive: () => () => {},
	onLiveReconnect: () => () => {}
}));
vi.mock('svelte-sonner', () => ({
	toast: Object.assign((m: string) => h.toastPlain(m), {
		success: (m: string) => h.toastSuccess(m)
	})
}));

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

/** A fresh module per test — `focusState` is a singleton with a live ticker. */
async function freshStore() {
	vi.resetModules();
	const { focusState } = await import('./focus-state.svelte.js');
	return focusState;
}

/** Let every pending promise settle without moving the derivation clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.clearAllMocks();
	vi.useFakeTimers();
	vi.setSystemTime(T0);
	// Implementations, not just call logs: `clearAllMocks` leaves a previous
	// test's `mockResolvedValue` in place, which is how "abandon records nothing"
	// once passed a recorded session back.
	h.getLiveFocus.mockResolvedValue(null);
	h.stopFocus.mockResolvedValue({});
	h.recordFocus.mockResolvedValue({});
});

afterEach(() => {
	vi.useRealTimers();
});

describe('hydration', () => {
	it('reads the server row on first access, without being told to', () => {
		h.getLiveFocus.mockResolvedValue(running());
		return (async () => {
			const store = await freshStore();
			expect(store.session).toBeNull(); // the read that triggers it
			await settle();
			expect(h.getLiveFocus).toHaveBeenCalledTimes(1);
			expect(store.session?.version).toBe(3);
			expect(store.active).toBe(true);
			expect(store.loading).toBe(false);
		})();
	});

	it('hydrates only once however many surfaces read it', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		void store.active;
		void store.mmss;
		await settle();
		expect(h.getLiveFocus).toHaveBeenCalledTimes(1);
	});

	it('says nothing is running when the server has no row', async () => {
		const store = await freshStore();
		void store.session;
		await settle();
		expect(store.active).toBe(false);
		expect(store.mmss).toBe('00:00');
		expect(h.toastPlain).not.toHaveBeenCalled();
	});
});

describe('derived display', () => {
	it('counts down from the row and the clock, never from a stored countdown', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		expect(store.mmss).toBe('25:00');
		await vi.advanceTimersByTimeAsync(90_000);
		expect(store.mmss).toBe('23:30');
		expect(store.phase).toBe('work');
		expect(Math.round(store.pct)).toBe(6);
	});

	it('rolls a sleeping surface forward instead of drifting', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		// Nothing was watched for half an hour (a closed laptop); the row is simply
		// read forward when the clock next moves.
		await vi.advanceTimersByTimeAsync(27 * MIN);
		expect(store.phase).toBe('break');
		expect(store.completedIntervals).toBe(1);
		expect(store.mmss).toBe('03:00');
	});

	it('announces an interval it WATCHES roll over, once', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		await vi.advanceTimersByTimeAsync(26 * MIN);
		await vi.advanceTimersByTimeAsync(1000);
		expect(h.toastSuccess).toHaveBeenCalledTimes(1);
		expect(h.toastSuccess).toHaveBeenCalledWith('Interval 1 done — breathe for 5 min.');
	});

	it('stays silent about intervals that were already earned when it hydrated', async () => {
		// Someone reloads 70 minutes into a run: two intervals are history, not news.
		h.getLiveFocus.mockResolvedValue(running());
		vi.setSystemTime(T0 + 70 * MIN);
		const store = await freshStore();
		void store.session;
		await settle();
		await vi.advanceTimersByTimeAsync(2000);
		expect(store.completedIntervals).toBe(2);
		expect(h.toastSuccess).not.toHaveBeenCalled();
	});
});

describe('optimistic transitions', () => {
	it('pauses on screen immediately, then takes the server row', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		await vi.advanceTimersByTimeAsync(10 * MIN);
		const server = running({
			phase: 'paused',
			pausedFrom: 'work',
			pausedRemainingSec: 900,
			version: 4
		});
		delete server.phaseEndsAt;
		let release: (s: LiveFocusSession) => void = () => {};
		h.pauseFocus.mockReturnValue(new Promise((r) => (release = r)));

		const pending = store.pause();
		// Before the server has said anything at all:
		expect(store.phase).toBe('paused');
		expect(store.remainingSec).toBe(15 * 60);
		// …and it carried the version it RENDERED, not a guess.
		expect(h.pauseFocus).toHaveBeenCalledWith(3);

		release(server);
		await pending;
		expect(store.session?.version).toBe(4);
		expect(store.phase).toBe('paused');
	});

	it('starts a run without waiting, and lets the server own startedAt', async () => {
		const store = await freshStore();
		void store.session;
		await settle();

		const server = running({ startedAt: new Date(T0 - 5 * MIN).toISOString(), version: 1 });
		h.startFocus.mockResolvedValue(server);
		const pending = store.start(25, 5, 't1');
		expect(store.active).toBe(true);
		expect(store.session?.todoId).toBe('t1');
		await pending;
		expect(h.startFocus).toHaveBeenCalledWith({
			workMin: 25,
			breakMin: 5,
			todoId: 't1',
			replace: false
		});
		expect(store.session?.startedAt).toBe(server.startedAt);
	});
});

describe('losing a race', () => {
	it('adopts the fresh server state on a 409 and says so gently', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		// Somebody paused on their phone; this tab's version is stale.
		const fresh = running({
			phase: 'paused',
			pausedFrom: 'work',
			pausedRemainingSec: 300,
			version: 9
		});
		delete fresh.phaseEndsAt;
		h.pauseFocus.mockRejectedValue(
			new PendiApiError(409, 'conflict', { code: 'FOCUS_VERSION_CONFLICT' })
		);
		h.getLiveFocus.mockResolvedValue(fresh);

		await store.pause();
		await settle();

		expect(store.session?.version).toBe(9);
		expect(store.remainingSec).toBe(300);
		// The press was REFUSED, and the line says so. "Picked up your timer" would
		// describe a benign sync and quietly hide that the pause never happened.
		expect(h.toastPlain).toHaveBeenCalledWith(
			"Your timer moved on somewhere else — that didn't go through."
		);
		// The one thing that is always wrong: retrying with the stale version.
		expect(h.pauseFocus).toHaveBeenCalledTimes(1);
	});

	it('adopts a timer that was already running rather than starting a second', async () => {
		const store = await freshStore();
		void store.session;
		await settle();

		const theirs = running({ version: 12 });
		h.startFocus.mockRejectedValue(
			new PendiApiError(409, 'active', { code: 'FOCUS_ALREADY_ACTIVE' })
		);
		h.getLiveFocus.mockResolvedValue(theirs);

		await store.start(50, 10);
		await settle();
		expect(store.session?.version).toBe(12);
		expect(store.session?.workMin).toBe(25);
		// A different fact from a version conflict: this press DID land somewhere,
		// and the surface has simply caught up with it.
		expect(h.toastPlain).toHaveBeenCalledWith('Picked up your timer from somewhere else.');
	});

	it('keeps the NEWEST press when replies come back out of order', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		const held = running({
			phase: 'paused',
			pausedFrom: 'work',
			pausedRemainingSec: 900,
			version: 4
		});
		delete held.phaseEndsAt;
		const backAgain = running({ version: 5 });

		let releasePause: (s: LiveFocusSession) => void = () => {};
		let releaseResume: (s: LiveFocusSession) => void = () => {};
		h.pauseFocus.mockReturnValue(new Promise((r) => (releasePause = r)));
		h.resumeFocus.mockReturnValue(new Promise((r) => (releaseResume = r)));

		const pausing = store.pause();
		const resuming = store.resume();

		// The resume is answered first, then the pause — the reply order the
		// network is free to choose and the press order the person did not.
		releaseResume(backAgain);
		await settle();
		releasePause(held);
		await Promise.all([pausing, resuming]);
		await settle();

		// The pause's reply is stale, not wrong: adopting it would undo a press the
		// person made after it and leave the timer held when they asked it to run.
		expect(store.phase).toBe('work');
		expect(store.session?.version).toBe(5);
	});

	it('does not let a reply resurrect a session that was stopped', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		let releasePause: (s: LiveFocusSession) => void = () => {};
		h.pauseFocus.mockReturnValue(new Promise((r) => (releasePause = r)));

		const pausing = store.pause();
		await store.stop('abandon');
		expect(store.active).toBe(false);

		releasePause(running({ version: 4 }));
		await pausing;
		await settle();
		expect(store.active).toBe(false);
	});
});

describe('ended somewhere else', () => {
	it('cleans up quietly and says so once', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();
		expect(store.active).toBe(true);

		h.getLiveFocus.mockResolvedValue(null);
		await store.refresh();

		expect(store.active).toBe(false);
		expect(store.mmss).toBe('00:00');
		expect(h.toastPlain).toHaveBeenCalledWith('That focus session wrapped up somewhere else.');
	});

	it('does not mourn a session that was never there', async () => {
		const store = await freshStore();
		void store.session;
		await settle();
		await store.refresh();
		expect(h.toastPlain).not.toHaveBeenCalled();
	});
});

describe('stopping', () => {
	it('returns what the server recorded, and clears the timer', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		h.stopFocus.mockResolvedValue({ recorded: { completedIntervals: 2 } });
		const res = await store.stop('finish');
		expect(h.stopFocus).toHaveBeenCalledWith({ version: 3, outcome: 'finish' });
		expect(res.recorded?.completedIntervals).toBe(2);
		expect(store.active).toBe(false);
	});

	it('records nothing on abandon', async () => {
		h.getLiveFocus.mockResolvedValue(running());
		const store = await freshStore();
		void store.session;
		await settle();

		const res = await store.stop('abandon');
		expect(h.stopFocus).toHaveBeenCalledWith({ version: 3, outcome: 'abandon' });
		expect(res.recorded).toBeUndefined();
		expect(h.recordFocus).not.toHaveBeenCalled();
	});
});

describe('standalone (no server to hold the row)', () => {
	it('falls back to a local session driven by the same derivation', async () => {
		h.getLiveFocus.mockRejectedValue(new ServerRequiredError('focus'));
		const store = await freshStore();
		void store.session;
		await settle();

		await store.start(25, 5);
		expect(store.active).toBe(true);
		expect(store.mmss).toBe('25:00');
		// Nothing was asked of a server that isn't there.
		expect(h.startFocus).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(90_000);
		expect(store.mmss).toBe('23:30');

		await store.pause();
		expect(store.phase).toBe('paused');
		expect(h.pauseFocus).not.toHaveBeenCalled();
	});

	it('probes for a server exactly once', async () => {
		h.getLiveFocus.mockRejectedValue(new ServerRequiredError('focus'));
		const store = await freshStore();
		void store.session;
		await settle();
		await store.start(25, 5);
		await store.pause();
		await store.resume();
		expect(h.getLiveFocus).toHaveBeenCalledTimes(1);
	});

	it('keeps its stat: a finished local run is recorded the old way', async () => {
		h.getLiveFocus.mockRejectedValue(new ServerRequiredError('focus'));
		const store = await freshStore();
		void store.session;
		await settle();

		await store.start(25, 5);
		await vi.advanceTimersByTimeAsync(26 * MIN);
		const res = await store.stop('finish');

		expect(h.stopFocus).not.toHaveBeenCalled();
		expect(h.recordFocus).toHaveBeenCalledTimes(1);
		expect(h.recordFocus.mock.calls[0][0]).toMatchObject({ completedIntervals: 1, workMin: 25 });
		expect(res.recorded?.completedIntervals).toBe(1);
		expect(store.active).toBe(false);
	});

	it('records nothing for a local run with no completed interval', async () => {
		h.getLiveFocus.mockRejectedValue(new ServerRequiredError('focus'));
		const store = await freshStore();
		void store.session;
		await settle();

		await store.start(25, 5);
		await vi.advanceTimersByTimeAsync(4 * MIN);
		const res = await store.stop('finish');
		expect(h.recordFocus).not.toHaveBeenCalled();
		expect(res.recorded).toBeUndefined();
	});
});
