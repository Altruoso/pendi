// The live pomodoro: this app's cache of the server-held `focus_state` row (one
// per person), rendered identically by every surface. See docs/BOT.md.
//
// Nothing ticks. The interval below moves a CLOCK, and every display value comes
// from `deriveFocusNow` (@pendi/types), so a sleeping laptop wakes up correct
// rather than drifting. Every mutation carries the version it RENDERED and the
// server compare-and-sets on it; the only correct answer to the 409 is to draw
// what the server actually has, never to retry with the stale version. A press
// applies locally through `focus-transitions.ts` first, then the server's row
// replaces it. Standalone (byok / on-device) has no row to cache, so the session
// lives in memory and goes through the same transitions and derivation.

import { toast } from 'svelte-sonner';
import { deriveFocusNow, type DerivedFocus, type LiveFocusSession } from '@pendi/types';
import { PendiApiError } from '@pendi/client';
import { api, ServerRequiredError } from './api.js';
import { onLive, onLiveReconnect } from './live.js';
import {
	attachedSession,
	pausedSession,
	recordedFromSession,
	resumedSession,
	startedSession
} from './focus-transitions.js';

const TICK_MS = 1000;

export type FocusStopResult = { recorded?: { completedIntervals: number } };

/** Feature-detected once (a `ServerRequiredError` from the api port), then kept. */
type Backing = 'unknown' | 'server' | 'local';

/** The derivation of a session that isn't there, so no caller branches on null to
 *  draw an idle timer. */
const IDLE: DerivedFocus = {
	phase: 'paused',
	remainingSec: 0,
	completedIntervals: 0,
	stale: false
};

class FocusStateStore {
	#session = $state<LiveFocusSession | null>(null);
	#now = $state(Date.now());
	#backing: Backing = 'unknown';
	#hydrated = false;
	#subscribed = false;
	#ticker: ReturnType<typeof setInterval> | undefined;
	/** The interval count last DRAWN, so a rollover is announced once. Null until
	 *  the first derivation, so hydrating a session that already earned four
	 *  intervals stays silent instead of toasting four times. */
	#announced: number | null = null;
	/**
	 * Which press we are on; a reply is adopted only while its press is still the
	 * newest one. Replies land out of order — pause then resume, the resume
	 * answered first — and without this the LOSER's row stays on screen until
	 * some later event corrects it. Comparing `version` would not do: a run
	 * started after a stop begins again at 1, so the newer row can carry the
	 * smaller number.
	 */
	#seq = 0;

	/** Reading this is what triggers hydration, so a component need only render to
	 *  be correct. */
	get session(): LiveFocusSession | null {
		this.#ensure();
		return this.#session;
	}

	get active(): boolean {
		return this.session !== null;
	}

	/** True until the server's answer has been read once. A guard on the START
	 *  ACTION — pressing it before we know a run is already going is how a second
	 *  one gets asked for — never a reason to withhold the idle view. */
	get loading(): boolean {
		this.#ensure();
		return !this.#hydrated;
	}

	/** Derived, never stored. */
	get at(): DerivedFocus {
		const s = this.session;
		return s ? deriveFocusNow(s, this.#now) : IDLE;
	}

	get phase(): DerivedFocus['phase'] {
		return this.at.phase;
	}
	get remainingSec(): number {
		return this.at.remainingSec;
	}
	get completedIntervals(): number {
		return this.at.completedIntervals;
	}
	/** Untouched for over twelve hours. Surfaced as an offer to tidy up, never as
	 *  an alarm and never by deleting it — Pendi does not repair what it doesn't
	 *  own. */
	get stale(): boolean {
		return this.at.stale;
	}

	get mmss(): string {
		const r = this.remainingSec;
		return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
	}

	/** 0–100. */
	get pct(): number {
		const s = this.#session;
		if (!s) return 0;
		const at = this.at;
		const mins = at.phase === 'break' ? s.breakMin : s.workMin;
		const total = Math.max(1, mins * 60);
		return 100 - (at.remainingSec / total) * 100;
	}

	get todoId(): string | undefined {
		return this.session?.todoId;
	}

	async start(workMin: number, breakMin: number, todoId?: string): Promise<void> {
		// The ONE press that can arrive before we know where the row lives, since
		// it is the one needing no session on screen first. Settle that before
		// predicting anything: a hydration landing on top of an optimistic row
		// would flicker the press away and then put it back.
		const local = this.#settled ? this.#isLocal : await this.#localBacked();
		const mine = ++this.#seq;
		this.#adopt(startedSession({ workMin, breakMin, todoId }, Date.now()));
		if (local) return;
		try {
			this.#adoptIfCurrent(
				mine,
				await api.startFocus({ workMin, breakMin, todoId, replace: false })
			);
		} catch (err) {
			// FOCUS_ALREADY_ACTIVE means another surface got there first, and the
			// honest answer is that person's real timer — so adopt it rather than
			// sending a `replace` nobody asked for. (Reset is where replacing lives.)
			await this.#recover(err, 'start', mine);
		}
	}

	async pause(): Promise<void> {
		const s = this.#session;
		if (!s) return;
		const version = s.version;
		const mine = ++this.#seq;
		this.#adopt(pausedSession(s, Date.now()));
		if (this.#isLocal) return;
		try {
			this.#adoptIfCurrent(mine, await api.pauseFocus(version));
		} catch (err) {
			await this.#recover(err, 'pause', mine);
		}
	}

	async resume(): Promise<void> {
		const s = this.#session;
		if (!s) return;
		const version = s.version;
		const mine = ++this.#seq;
		this.#adopt(resumedSession(s, Date.now()));
		if (this.#isLocal) return;
		try {
			this.#adoptIfCurrent(mine, await api.resumeFocus(version));
		} catch (err) {
			await this.#recover(err, 'resume', mine);
		}
	}

	/** `null` clears it. */
	async attach(todoId: string | null): Promise<void> {
		const s = this.#session;
		if (!s) return;
		const version = s.version;
		const mine = ++this.#seq;
		this.#adopt(attachedSession(s, todoId, Date.now()));
		if (this.#isLocal) return;
		try {
			this.#adoptIfCurrent(mine, await api.updateLiveFocus({ version, todoId }));
		} catch (err) {
			await this.#recover(err, 'attach', mine);
		}
	}

	/** `finish` records what was completed; `abandon` throws it away — the difference
	 *  between "that's my session" and "never mind, mis-tap". */
	async stop(outcome: 'finish' | 'abandon'): Promise<FocusStopResult> {
		const s = this.#session;
		if (!s) return {};
		const version = s.version;
		const now = Date.now();
		const local = this.#isLocal;
		// A sequence number here too, so a pause or resume still in flight cannot
		// resurrect the run its reply describes.
		const mine = ++this.#seq;
		this.#adopt(null);

		if (local) {
			if (outcome !== 'finish') return {};
			// Standalone keeps its stat: no server row to record it, so the finished
			// run goes straight down the stats door.
			const record = recordedFromSession(s, now);
			if (!record) return {};
			try {
				await api.recordFocus(record);
				return { recorded: { completedIntervals: record.completedIntervals } };
			} catch {
				return {};
			}
		}

		try {
			const res = await api.stopFocus({ version, outcome });
			return res.recorded ? { recorded: res.recorded } : {};
		} catch (err) {
			// A conflict on stop is not worth a "somebody moved first" toast: the
			// timer is going away either way.
			if (err instanceof PendiApiError && err.status === 409) {
				if (mine === this.#seq) await this.refresh({ quiet: true });
				return {};
			}
			await this.#recover(err, 'stop', mine);
			return {};
		}
	}

	/** `quiet` suppresses the "wrapped up elsewhere" note for the cases that already
	 *  have their own answer — a stop we just made, the first hydration. */
	async refresh(opts: { quiet?: boolean } = {}): Promise<void> {
		if (this.#backing === 'local') return;
		try {
			const next = await api.getLiveFocus();
			this.#backing = 'server';
			const had = this.#session !== null;
			this.#adopt(next);
			if (had && next === null && !opts.quiet) {
				toast('That focus session wrapped up somewhere else.');
			}
		} catch (err) {
			if (err instanceof ServerRequiredError) {
				// No server in this mode: what's in memory IS the session.
				this.#backing = 'local';
				return;
			}
			// A transient failure leaves the cached row alone; the next live event,
			// reconnect or tick re-reads it.
		} finally {
			this.#hydrated = true;
		}
	}

	#ensure(): void {
		if (this.#subscribed) return;
		this.#subscribed = true;
		onLive('focus.changed', () => void this.refresh());
		// Events missed while the pipe was down are indistinguishable from no events at
		// all, so a reconnect re-reads unconditionally.
		onLiveReconnect(() => void this.refresh());
		void this.refresh({ quiet: true });
	}

	#adoptIfCurrent(mine: number, next: LiveFocusSession | null): void {
		if (mine !== this.#seq) return;
		this.#adopt(next);
	}

	#adopt(next: LiveFocusSession | null): void {
		this.#session = next;
		this.#now = Date.now();
		if (next === null) {
			this.#announced = null;
			this.#stopTicking();
			return;
		}
		if (this.#announced === null)
			this.#announced = deriveFocusNow(next, this.#now).completedIntervals;
		this.#startTicking();
	}

	#startTicking(): void {
		if (this.#ticker !== undefined || typeof setInterval === 'undefined') return;
		this.#ticker = setInterval(() => this.#tick(), TICK_MS);
	}

	#stopTicking(): void {
		if (this.#ticker === undefined) return;
		clearInterval(this.#ticker);
		this.#ticker = undefined;
	}

	#tick(): void {
		const s = this.#session;
		if (!s) {
			this.#stopTicking();
			return;
		}
		this.#now = Date.now();
		const at = deriveFocusNow(s, this.#now);
		if (this.#announced !== null && at.completedIntervals > this.#announced) {
			const n = at.completedIntervals;
			toast.success(
				at.phase === 'break'
					? `Interval ${n} done — breathe for ${s.breakMin} min.`
					: `Interval ${n} done — straight into the next one.`
			);
		}
		this.#announced = at.completedIntervals;
	}

	get #settled(): boolean {
		return this.#backing !== 'unknown';
	}

	/** Standalone as far as we know — a SYNCHRONOUS read, safe for every action
	 *  except `start`, since the others all require a session on screen and that
	 *  means hydration has settled this. Unsettled answers `false`, the write goes
	 *  out, and a `ServerRequiredError` lands us in local mode one trip later. */
	get #isLocal(): boolean {
		return this.#backing === 'local';
	}

	/** The async form, for the one caller that can arrive before anything has been
	 *  read (`start`). */
	async #localBacked(): Promise<boolean> {
		// Read through the getters: `refresh` is what SETS the backing, and a direct
		// comparison here would let TypeScript narrow the field to the value it had
		// before the await and then call the real check unreachable.
		if (this.#settled) return this.#isLocal;
		await this.refresh({ quiet: true });
		return this.#isLocal;
	}

	/**
	 * Something went wrong on a write; end up drawing the truth either way.
	 *
	 * Both 409 codes carry the fresh row in the response BODY, which
	 * `PendiApiError` does not expose (it parses `status`, `code` and `detail`
	 * only), so this re-reads rather than unpacking it. They are two different
	 * pieces of news: `FOCUS_ALREADY_ACTIVE` means the press DID land, earlier and
	 * elsewhere, while `FOCUS_VERSION_CONFLICT` means it was REFUSED — one line
	 * for both would hide that the pause the person asked for did not happen.
	 */
	async #recover(err: unknown, action: string, mine?: number): Promise<void> {
		if (err instanceof ServerRequiredError) {
			// The optimistic row applied above is the session now.
			this.#backing = 'local';
			return;
		}
		// A superseded press has been overtaken by a newer one; re-reading for it
		// would drag the screen back to where it used to be.
		if (mine !== undefined && mine !== this.#seq) return;
		if (err instanceof PendiApiError && err.status === 409) {
			await this.refresh({ quiet: true });
			toast(
				err.code === 'FOCUS_VERSION_CONFLICT'
					? "Your timer moved on somewhere else — that didn't go through."
					: 'Picked up your timer from somewhere else.'
			);
			return;
		}
		console.error('[focus] could not', action, err);
		// Never leave an optimistic row standing on an unexplained failure.
		await this.refresh({ quiet: true });
	}
}

export const focusState = new FocusStateStore();
