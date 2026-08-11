// The live pomodoro, as this app sees it.
//
// The timer used to be a countdown inside one component, which meant it existed
// only in the tab that drew it: a reload lost it, a second device knew nothing
// about it, and a chat bot could not see it at all. It is now a SERVER-HELD row
// (`focus_state`, one per person) and this store is the app's cache of it —
// hydrated on first read, refreshed whenever the server says it changed, and
// rendered identically by every surface that mounts it. See docs/BOT.md.
//
// Three rules hold this together, and each one removes a class of bug:
//
//  1. **Nothing ticks; everything derives.** The 1-second interval below moves a
//     CLOCK, never a countdown. Every display value comes from
//     `deriveFocusNow(session, now)` (@pendi/types) — the single derivation the
//     API, the web app, the native app and the bot all share. A sleeping laptop
//     therefore wakes up correct instead of drifting, and a session left alone
//     through three cycles reads forward to the phase it is genuinely in.
//  2. **Every mutation carries the version it RENDERED.** The server
//     compare-and-sets on it, so a device that has had the timer on screen for
//     ten minutes cannot pause a phase that already turned over. The loser of a
//     race is told (409 `FOCUS_VERSION_CONFLICT`), and the only correct response
//     is to draw what the server actually has — never to retry with the stale
//     version.
//  3. **Optimism is a prediction, not a claim.** A press applies locally through
//     `focus-transitions.ts` so the UI answers instantly, then the server's row
//     replaces it. Predicting with the same rules the server applies is what
//     makes the swap invisible.
//
// Standalone (byok / on-device) has no server to hold the row, so the store
// keeps the session in memory and drives it through the SAME transitions and the
// SAME derivation — the feature degrades to one device rather than disappearing.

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

/** How often the derivation clock moves. Not a countdown — see the header. */
const TICK_MS = 1000;

/** What a stop left behind, so a caller can say "3 intervals in the bank". */
export type FocusStopResult = { recorded?: { completedIntervals: number } };

/** Where the row lives. Feature-detected ONCE (a `ServerRequiredError` from the
 *  api port) and remembered, so standalone never re-probes a server it hasn't
 *  got and connected mode never pays for the check twice. */
type Backing = 'unknown' | 'server' | 'local';

/** The derivation of a session that isn't there — what every getter reads when
 *  nothing is running, so callers never branch on null to draw an idle timer. */
const IDLE: DerivedFocus = {
	phase: 'paused',
	remainingSec: 0,
	completedIntervals: 0,
	stale: false
};

class FocusStateStore {
	#session = $state<LiveFocusSession | null>(null);
	/** The clock the derivation reads. Moved by the ticker; never a countdown. */
	#now = $state(Date.now());
	#backing: Backing = 'unknown';
	#hydrated = false;
	#subscribed = false;
	#ticker: ReturnType<typeof setInterval> | undefined;
	/** The interval count last DRAWN, so a phase rolling over can be announced
	 *  once. Null until the first derivation, which is why hydrating a session
	 *  that already earned four intervals stays silent instead of toasting four
	 *  times. */
	#announced: number | null = null;
	/**
	 * Which press we are on. Bumped by every mutation; a reply is adopted only if
	 * its press is still the newest one.
	 *
	 * Replies can land out of order — pause then resume, the resume answered
	 * first — and without this the LOSER's row is what stays on screen until some
	 * later event happens to correct it. It also stops a reply from resurrecting
	 * a session the user has since stopped. Comparing `version` instead would not
	 * do: a run started after a stop begins again at 1, so the newer row can
	 * carry the smaller number.
	 */
	#seq = 0;

	// ── Reading ────────────────────────────────────────────────────────────────

	/** The raw row, or null when nothing is running. Reading it is what triggers
	 *  hydration, so a component need only render to be correct. */
	get session(): LiveFocusSession | null {
		this.#ensure();
		return this.#session;
	}

	/** Is there a run at all? The mini-pill's whole condition. */
	get active(): boolean {
		return this.session !== null;
	}

	/** True until the first read of the server's answer, which is what the Start
	 *  button is disabled on: pressing it before we know whether a run is already
	 *  going is the one way to end up asking for a second one. It is a guard on
	 *  the ACTION, not a reason to withhold the idle view — hydration begins the
	 *  moment any surface reads this store (the mini-pill does, at page load), so
	 *  a loading state on the sheet would be chrome for a moment nobody sees. */
	get loading(): boolean {
		this.#ensure();
		return !this.#hydrated;
	}

	/** Everything the row means right now, derived — never stored. */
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
	/** Untouched for over twelve hours: almost certainly a run someone walked
	 *  away from. Surfaced as an offer to tidy up, never as an alarm, and never
	 *  by deleting it — Pendi does not silently repair what it does not own. */
	get stale(): boolean {
		return this.at.stale;
	}

	/** `mm:ss` for the big display and the pill. */
	get mmss(): string {
		const r = this.remainingSec;
		return `${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
	}

	/** How far through the current phase, 0–100, for the Progress bar. */
	get pct(): number {
		const s = this.#session;
		if (!s) return 0;
		const at = this.at;
		const mins = at.phase === 'break' ? s.breakMin : s.workMin;
		const total = Math.max(1, mins * 60);
		return 100 - (at.remainingSec / total) * 100;
	}

	/** What this run is for, if anything. */
	get todoId(): string | undefined {
		return this.session?.todoId;
	}

	// ── Writing ────────────────────────────────────────────────────────────────

	/** Begin a run. The server owns `startedAt`; the optimistic row is replaced
	 *  by whatever it says. */
	async start(workMin: number, breakMin: number, todoId?: string): Promise<void> {
		// The ONE press that can arrive before we know where the row lives, because
		// it is the one that needs no session on screen first. Settle that before
		// predicting anything: a hydration landing on top of an optimistic row
		// would flicker the press away and then put it back. Once known (which is
		// every later press), this is synchronous.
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
			// FOCUS_ALREADY_ACTIVE means another surface got there first. The honest
			// answer is that person's real timer, not a second one — so adopt it
			// rather than sending `replace` nobody asked for. (Replacing IS offered:
			// Reset abandons what's running, and Start then has a clear field.)
			await this.#recover(err, 'start', mine);
		}
	}

	/** Hold the current phase, keeping its remainder. */
	async pause(): Promise<void> {
		const s = this.#session;
		if (!s) return;
		const version = s.version;
		const mine = ++this.#seq;
		// Synchronous, so the button answers within the frame it was pressed. A
		// session on screen means hydration already ran, so `#isLocal` is settled.
		this.#adopt(pausedSession(s, Date.now()));
		if (this.#isLocal) return;
		try {
			this.#adoptIfCurrent(mine, await api.pauseFocus(version));
		} catch (err) {
			await this.#recover(err, 'pause', mine);
		}
	}

	/** Pick the held phase back up from where it stopped. */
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

	/** Re-point the run at a to-do, or with `null` at nothing. */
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

	/**
	 * End the run. `finish` records what was completed; `abandon` throws it away
	 * — the difference between "that's my session" and "never mind, mis-tap".
	 *
	 * The session is cleared optimistically either way: a stop is the one action
	 * whose local answer cannot be wrong, because the row is gone on the server
	 * too. Returns what was recorded, so a caller can say so.
	 */
	async stop(outcome: 'finish' | 'abandon'): Promise<FocusStopResult> {
		const s = this.#session;
		if (!s) return {};
		const version = s.version;
		const now = Date.now();
		const local = this.#isLocal;
		// Stopping takes a sequence number too, so a pause or resume still in
		// flight cannot resurrect the run its reply describes.
		const mine = ++this.#seq;
		this.#adopt(null);

		if (local) {
			if (outcome !== 'finish') return {};
			// Standalone keeps its stat: no server row to record, so the finished run
			// goes down the same door the component used to use.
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
			// timer is going away either way, and the refetch below tells the truth
			// about whether anything is still running.
			if (err instanceof PendiApiError && err.status === 409) {
				if (mine === this.#seq) await this.refresh({ quiet: true });
				return {};
			}
			await this.#recover(err, 'stop', mine);
			return {};
		}
	}

	// ── Staying honest ─────────────────────────────────────────────────────────

	/**
	 * Re-read the server's row and adopt it.
	 *
	 * `quiet` suppresses the "wrapped up elsewhere" note for the cases that
	 * already have their own answer (a stop we just made, the first hydration).
	 */
	async refresh(opts: { quiet?: boolean } = {}): Promise<void> {
		if (this.#backing === 'local') return;
		try {
			const next = await api.getLiveFocus();
			this.#backing = 'server';
			const had = this.#session !== null;
			this.#adopt(next);
			// The row is gone but we were drawing it: somebody finished (or
			// abandoned) this run on another device. Clean up quietly and say so
			// once — no alarm, and nothing to do about it.
			if (had && next === null && !opts.quiet) {
				toast('That focus session wrapped up somewhere else.');
			}
		} catch (err) {
			if (err instanceof ServerRequiredError) {
				// No server in this mode: whatever is in memory IS the session.
				this.#backing = 'local';
				return;
			}
			// A transient failure leaves the cached row alone; the next live event,
			// reconnect or tick re-reads it.
		} finally {
			this.#hydrated = true;
		}
	}

	/** First read wires everything up: one hydration, one live subscription. */
	#ensure(): void {
		if (this.#subscribed) return;
		this.#subscribed = true;
		// A payload-less nudge — the row is the source of truth, so the answer to
		// "it changed" is always to go and read it.
		onLive('focus.changed', () => void this.refresh());
		// Events missed while the pipe was down are indistinguishable from no
		// events at all, so a reconnect re-reads unconditionally.
		onLiveReconnect(() => void this.refresh());
		void this.refresh({ quiet: true });
	}

	/** Adopt a reply only while its press is still the newest one. A superseded
	 *  reply is not wrong, just stale — and drawing it would undo the press the
	 *  person made after it. */
	#adoptIfCurrent(mine: number, next: LiveFocusSession | null): void {
		if (mine !== this.#seq) return;
		this.#adopt(next);
	}

	/** Replace the session and keep the ticker in step with it. */
	#adopt(next: LiveFocusSession | null): void {
		this.#session = next;
		this.#now = Date.now();
		if (next === null) {
			this.#announced = null;
			this.#stopTicking();
			return;
		}
		// Hydrating a run that already earned intervals must not announce them all;
		// only a rollover we WATCH happen is news.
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

	/** Move the clock, and notice a phase turning over. */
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

	/** Has the backing been worked out yet? False only before the first read. */
	get #settled(): boolean {
		return this.#backing !== 'unknown';
	}

	/**
	 * Standalone, as far as we know — a SYNCHRONOUS read, so a press can predict
	 * within its own frame.
	 *
	 * Safe for every action except `start`, because those all require a session
	 * on screen, and a session on screen means hydration has already settled
	 * this. If it somehow hasn't, the answer is `false`, the write goes out, and
	 * a `ServerRequiredError` puts us in local mode with the optimistic row
	 * already standing — the same place, one round trip later.
	 */
	get #isLocal(): boolean {
		return this.#backing === 'local';
	}

	/**
	 * Is this a standalone profile? Feature-detected once, then remembered.
	 *
	 * The async form, for the one caller that can arrive before anything has been
	 * read (`start`).
	 */
	async #localBacked(): Promise<boolean> {
		// Read through the getters: `refresh` is what SETS the backing, and a direct
		// comparison here would let TypeScript narrow the field to the value it had
		// before the await and then call the real check unreachable.
		if (this.#settled) return this.#isLocal;
		await this.refresh({ quiet: true });
		return this.#isLocal;
	}

	/**
	 * Something went wrong on a write. Work out what, and end up drawing the
	 * truth either way.
	 *
	 * The 409 branch is the interesting one. Both codes mean somebody else moved
	 * first, and both carry the fresh row in the response BODY — which
	 * `PendiApiError` does not expose (it parses `status`, `code` and `message`
	 * only). So we re-read instead of unpacking it: one extra GET on a rare race,
	 * and the outcome BOT.md asks for — re-render, never retry with a stale
	 * version.
	 *
	 * They are two different pieces of news, though, and get two different lines:
	 *
	 *   • `FOCUS_ALREADY_ACTIVE` — the press DID land somewhere, just earlier and
	 *     elsewhere. There is a timer, it is yours, and this surface has simply
	 *     caught up with it.
	 *   • `FOCUS_VERSION_CONFLICT` — the press was REFUSED. Saying "picked up your
	 *     timer" here would describe a benign sync and quietly hide that the pause
	 *     the person just asked for did not happen.
	 */
	async #recover(err: unknown, action: string, mine?: number): Promise<void> {
		if (err instanceof ServerRequiredError) {
			// The optimistic row applied above is the session now.
			this.#backing = 'local';
			return;
		}
		// A superseded press has already been overtaken by a newer one; re-reading
		// for it would drag the screen back to where it used to be.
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

/** THE live-timer store. One per app: every surface renders the same session. */
export const focusState = new FocusStateStore();
