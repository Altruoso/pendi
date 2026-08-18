import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FocusStateRepository, type LiveFocusPatch } from '@pendi/data';
import {
  deriveFocusNow,
  type DerivedFocus,
  type LiveFocusSession,
  type StartFocusRequest,
  type StopFocusRequest,
  type StopFocusResponse,
  type UpdateLiveFocusRequest,
} from '@pendi/types';
import { USER_CUE_SINK, type UserCueSink } from '../realtime/user-cue.port';

/** A timer is already running and the caller did not say `replace`. */
export const FOCUS_ALREADY_ACTIVE = 'FOCUS_ALREADY_ACTIVE';

/** The caller's `version` is not the stored one — somebody moved first. */
export const FOCUS_VERSION_CONFLICT = 'FOCUS_VERSION_CONFLICT';

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The LIVE pomodoro: one server-held row per person, so a phone, a laptop and a
 * chat bot render the same timer and none of them ticks (docs/BOT.md).
 *
 * Two rules shape every method here.
 *
 * **Derive, don't tick.** The row stores explicit ACTIONS only — start, pause,
 * resume, retarget — and `deriveFocusNow` reads it forward to any instant. So
 * each mutation reads the row, derives what it MEANS right now, and writes the
 * result of applying the action to THAT, rather than to whatever the row last
 * recorded. A timer left alone through three cycles is paused at the phase it is
 * genuinely in, not the one it was in yesterday.
 *
 * **Compare-and-set on `version`, always.** Every write carries the version the
 * caller rendered, and the loser of a race is TOLD (409 with the fresh state)
 * rather than applied. That is not belt-and-braces for a rare case: three
 * devices and a bot can hold this timer on screen at once, and a device that has
 * had it up for ten minutes must not be able to pause a phase that already
 * turned over.
 */
@Injectable()
export class FocusService {
  constructor(
    private readonly state: FocusStateRepository,
    @Optional() @Inject(USER_CUE_SINK) private readonly cues?: UserCueSink,
  ) {}

  /**
   * Tell every surface holding this timer that it moved.
   *
   * This goes through {@link USER_CUE_SINK} rather than the local SSE hub
   * because the audience is not only this process: the chat adapter is its own
   * container, and it redraws its focus card off the bus. A cue that reached
   * only the sockets held here would leave that card frozen at whatever the
   * last press said — the exact failure a server-held timer exists to prevent.
   */
  private changed(userId: string): void {
    this.cues?.emitToUser(userId, { type: 'focus.changed' });
  }

  /**
   * The 409 a stale writer gets, carrying what the server actually holds.
   *
   * The body carries the fresh row because the ONLY correct response to this is
   * to re-render from it; a caller that retries with the same stale version
   * conflicts forever. Fetching it here (rather than returning the row we
   * happened to read on the way in) is deliberate — the write lost to somebody,
   * and what that somebody wrote is the thing worth reporting.
   */
  private async conflict(userId: string): Promise<never> {
    throw new ConflictException({
      code: FOCUS_VERSION_CONFLICT,
      message: 'That timer moved before this change landed.',
      state: await this.state.get(userId),
    });
  }

  /**
   * The running timer, or null.
   *
   * A stale row (nothing has touched it in over twelve hours) is returned like
   * any other, NOT swept: `DerivedFocus.stale` exists so a surface can offer to
   * tidy up — "still going?" — and deleting it here would answer that question
   * on the person's behalf and silently discard a session they might have meant
   * to finish. Pendi does not repair what it does not own.
   */
  get(userId: string): Promise<LiveFocusSession | null> {
    return this.state.get(userId);
  }

  /** The live row, or a 404 — the read every mutation starts from. */
  private async live(userId: string): Promise<LiveFocusSession> {
    const row = await this.state.get(userId);
    if (!row) throw new NotFoundException('No live focus session');
    return row;
  }

  /**
   * Begin a run.
   *
   * An existing timer refuses with `FOCUS_ALREADY_ACTIVE` and the fresh state,
   * so a second device can ASK before it throws away what the first one is
   * doing. `replace` is that question already answered: it abandons the standing
   * timer outright, recording NOTHING — this is the Reset gesture, not a stop,
   * and quietly filing a half-run as a completed session would inflate every
   * stat that reads those rows.
   */
  async start(
    userId: string,
    req: StartFocusRequest,
  ): Promise<LiveFocusSession> {
    const now = Date.now();
    const session: LiveFocusSession = {
      startedAt: iso(now),
      workMin: req.workMin,
      breakMin: req.breakMin,
      phase: 'work',
      phaseStartedAt: iso(now),
      phaseEndsAt: iso(now + req.workMin * 60_000),
      completedIntervals: 0,
      ...(req.todoId ? { todoId: req.todoId } : {}),
      ...(req.blockUid ? { blockUid: req.blockUid } : {}),
      version: 1,
      updatedAt: iso(now),
    };
    const created = await this.state.createFor(userId, session, {
      replace: req.replace,
    });
    // `createFor` answers null when a row already existed — which covers both
    // "one was already running" and the narrow race where another caller
    // created one between our read and our write, so there is no separate
    // pre-check to keep in step with it.
    if (!created) {
      throw new ConflictException({
        code: FOCUS_ALREADY_ACTIVE,
        message: 'A focus timer is already running.',
        state: await this.state.get(userId),
      });
    }
    this.changed(userId);
    return created;
  }

  /**
   * Apply a patch under the caller's version, or 409 with what is really there.
   *
   * Every mutation funnels through here so that the CAS can't be forgotten on
   * one path: `casUpdate` answers null for BOTH a version mismatch and a row
   * that has since vanished, and those are the same fact from the caller's side
   * — what you are holding is not what is stored.
   */
  private async write(
    userId: string,
    version: number,
    patch: LiveFocusPatch,
  ): Promise<LiveFocusSession> {
    const next = await this.state.casUpdate(userId, version, patch);
    if (!next) await this.conflict(userId);
    this.changed(userId);
    return next as LiveFocusSession;
  }

  /**
   * Hold the current phase, keeping its remainder.
   *
   * The remainder is taken from the DERIVED state, so pausing a timer that
   * rolled over unattended holds the phase it is actually in with the time
   * actually left in it. Clearing `phaseEndsAt` is what "paused" MEANS
   * structurally (LiveFocusSession's invariant 1) — a pause that only rewrote
   * the label would leave a deadline standing that the next reader counts down.
   */
  async pause(userId: string, version: number): Promise<LiveFocusSession> {
    const row = await this.live(userId);
    // One clock read per mutation: the instant the state is DERIVED at and the
    // instant it is STAMPED with have to be the same one, or the row records a
    // remainder measured a beat before the moment it claims to describe.
    const at = Date.now();
    const now = deriveFocusNow(row, at);
    // Already held: there is no change to make, so make none — but still refuse
    // a caller holding a stale version, who would otherwise read this as proof
    // their view was current.
    if (now.phase === 'paused') {
      if (row.version !== version) await this.conflict(userId);
      return row;
    }
    return this.write(userId, version, {
      phase: 'paused',
      phaseStartedAt: iso(at),
      phaseEndsAt: null,
      pausedFrom: now.phase,
      pausedRemainingSec: now.remainingSec,
      completedIntervals: now.completedIntervals,
    });
  }

  /**
   * Pick the held phase back up from exactly where it stopped — a fresh
   * deadline built from the remainder, and the pause fields cleared so the row
   * reads as running by structure and not merely by label.
   */
  async resume(userId: string, version: number): Promise<LiveFocusSession> {
    const row = await this.live(userId);
    const at = Date.now();
    const now = deriveFocusNow(row, at);
    if (now.phase !== 'paused') {
      if (row.version !== version) await this.conflict(userId);
      return row;
    }
    return this.write(userId, version, {
      phase: row.pausedFrom ?? 'work',
      phaseStartedAt: iso(at),
      phaseEndsAt: iso(at + now.remainingSec * 1000),
      pausedFrom: null,
      pausedRemainingSec: null,
      completedIntervals: now.completedIntervals,
    });
  }

  /**
   * Re-point a running timer at (or away from) what it is for.
   *
   * Absent leaves the field; an explicit `null` REMOVES it. Only those two
   * fields are written: the phase columns are left exactly as they are because
   * `deriveFocusNow` reproduces the current phase from them at any instant, so
   * rewriting them to equivalent values would add arithmetic without adding
   * truth — and a retarget is not a claim about the clock.
   */
  async update(
    userId: string,
    req: UpdateLiveFocusRequest,
  ): Promise<LiveFocusSession> {
    await this.live(userId);
    return this.write(userId, req.version, {
      ...(req.todoId !== undefined ? { todoId: req.todoId } : {}),
      ...(req.blockUid !== undefined ? { blockUid: req.blockUid } : {}),
    });
  }

  /**
   * End the run.
   *
   * `finish` writes down what was completed; `abandon` throws it away — the
   * difference between "that was my session" and "never mind, mis-tap". A
   * finish with no COMPLETED interval records nothing either: a stopwatch
   * stopped at four minutes is not a pomodoro, and inventing one inflates every
   * focus stat that reads those rows.
   *
   * Both halves — the record and the delete — are one version-guarded
   * transaction in the repository, which is what makes a double stop safe: two
   * taps, or a retried request, and the second holds a version that no longer
   * exists, so it writes nothing at all rather than filing the session twice.
   */
  async stop(
    userId: string,
    req: StopFocusRequest,
  ): Promise<StopFocusResponse> {
    const row = await this.live(userId);
    const at = Date.now();
    const now: DerivedFocus = deriveFocusNow(row, at);
    const worthKeeping =
      req.outcome === 'finish' && now.completedIntervals > 0
        ? {
            startedAt: row.startedAt,
            // The same instant the intervals were counted at, so a session can
            // never be filed as ending before the last one it claims.
            endedAt: iso(at),
            workMin: row.workMin,
            breakMin: row.breakMin,
            completedIntervals: now.completedIntervals,
            ...(row.todoId ? { todoId: row.todoId } : {}),
            ...(row.blockUid ? { blockUid: row.blockUid } : {}),
          }
        : null;
    const out = await this.state.stopAndRecord(
      userId,
      req.version,
      worthKeeping,
    );
    // Null is version skew — and note that the guarded delete is what runs even
    // when there is nothing to record, so an abandon cannot slip past the CAS
    // through an unguarded erase.
    if (!out) await this.conflict(userId);
    this.changed(userId);
    return out as StopFocusResponse;
  }
}
