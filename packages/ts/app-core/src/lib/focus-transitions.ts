// What a focus ACTION does to a live session row — start, pause, resume,
// retarget — as pure functions of the row plus one instant.
//
// These exist so the store has ONE description of each action instead of two.
// The same function serves both callers:
//
//   • connected mode: the OPTIMISTIC prediction drawn the moment a button is
//     pressed, replaced by the server's row when the reply lands. Predicting
//     with the same rules the server applies is what keeps the swap invisible.
//   • standalone (byok / on-device): the AUTHORITATIVE transition, because
//     there is no server row to be authoritative instead.
//
// Nothing here counts down. Every function reads the CURRENT state through
// `deriveFocusNow` (@pendi/types) — the one derivation every surface shares —
// so a phase that rolled over unattended is folded in before the action lands:
// pausing a timer whose work phase ended twenty minutes ago holds the BREAK it
// is genuinely in, and keeps the interval it genuinely earned.
//
// `version` is bumped locally so an optimistic row still reads as newer than
// the one it replaced. It is a prediction, not a claim: the server's own
// `version` overwrites it on reply, and a mutation always sends the version it
// last RENDERED (see focus-state.svelte.ts).

import { deriveFocusNow, type LiveFocusSession, type RecordFocusRequest } from '@pendi/types';

const iso = (ms: number) => new Date(ms).toISOString();

/** Begin a run. `version: 1` is the opening prediction — the server replies
 *  with the real row, and standalone mode has no one to disagree with. */
export function startedSession(
	input: { workMin: number; breakMin: number; todoId?: string; blockUid?: string },
	nowMs: number
): LiveFocusSession {
	return {
		startedAt: iso(nowMs),
		workMin: input.workMin,
		breakMin: input.breakMin,
		phase: 'work',
		phaseStartedAt: iso(nowMs),
		phaseEndsAt: iso(nowMs + input.workMin * 60_000),
		completedIntervals: 0,
		...(input.todoId ? { todoId: input.todoId } : {}),
		...(input.blockUid ? { blockUid: input.blockUid } : {}),
		version: 1,
		updatedAt: iso(nowMs)
	};
}

/**
 * Hold the current phase, keeping its remainder.
 *
 * `phaseEndsAt` is OMITTED rather than set to `undefined`: absent ⟺ paused is
 * invariant 1 in `LiveFocusSession`, and `deriveFocusNow` reads the structure
 * rather than trusting the `phase` label. Pausing an already-paused row is a
 * no-op — a double tap must not re-stamp the remainder it is holding.
 */
export function pausedSession(s: LiveFocusSession, nowMs: number): LiveFocusSession {
	const at = deriveFocusNow(s, nowMs);
	if (at.phase === 'paused') return s;
	return {
		startedAt: s.startedAt,
		workMin: s.workMin,
		breakMin: s.breakMin,
		phase: 'paused',
		phaseStartedAt: iso(nowMs),
		pausedFrom: at.phase,
		pausedRemainingSec: at.remainingSec,
		// The roll-forward is banked here: intervals earned while nobody was
		// looking survive the pause instead of being counted a second time.
		completedIntervals: at.completedIntervals,
		...(s.todoId ? { todoId: s.todoId } : {}),
		...(s.blockUid ? { blockUid: s.blockUid } : {}),
		version: s.version + 1,
		updatedAt: iso(nowMs)
	};
}

/** Pick the held phase back up from where it stopped. A row that isn't paused
 *  has nothing to resume, so it comes back untouched. */
export function resumedSession(s: LiveFocusSession, nowMs: number): LiveFocusSession {
	const at = deriveFocusNow(s, nowMs);
	if (at.phase !== 'paused') return s;
	const phase = s.pausedFrom ?? 'work';
	return {
		startedAt: s.startedAt,
		workMin: s.workMin,
		breakMin: s.breakMin,
		phase,
		phaseStartedAt: iso(nowMs),
		phaseEndsAt: iso(nowMs + at.remainingSec * 1000),
		completedIntervals: at.completedIntervals,
		...(s.todoId ? { todoId: s.todoId } : {}),
		...(s.blockUid ? { blockUid: s.blockUid } : {}),
		version: s.version + 1,
		updatedAt: iso(nowMs)
	};
}

/** Re-point a run at a to-do, or (with `null`) at nothing — the `UpdateLiveFocusRequest`
 *  rule, applied locally: absent leaves it, `null` REMOVES it, a value replaces it. */
export function attachedSession(
	s: LiveFocusSession,
	todoId: string | null,
	nowMs: number
): LiveFocusSession {
	const next: LiveFocusSession = {
		...s,
		version: s.version + 1,
		updatedAt: iso(nowMs)
	};
	if (todoId === null) delete next.todoId;
	else next.todoId = todoId;
	return next;
}

/**
 * The finished run a `finish` leaves behind, or `null` when there is nothing
 * worth keeping.
 *
 * This is standalone mode's copy of a rule the server owns in connected mode
 * (docs/BOT.md): **a finish with no completed interval records nothing at
 * all** — a stopwatch stopped at four minutes is not a pomodoro, and inventing
 * one inflates every focus stat that reads these rows.
 */
export function recordedFromSession(s: LiveFocusSession, nowMs: number): RecordFocusRequest | null {
	const at = deriveFocusNow(s, nowMs);
	if (at.completedIntervals <= 0) return null;
	return {
		startedAt: s.startedAt,
		endedAt: iso(nowMs),
		workMin: s.workMin,
		breakMin: s.breakMin,
		completedIntervals: at.completedIntervals,
		...(s.todoId ? { todoId: s.todoId } : {}),
		...(s.blockUid ? { blockUid: s.blockUid } : {})
	};
}
