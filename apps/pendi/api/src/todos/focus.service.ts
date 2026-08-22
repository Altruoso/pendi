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

export const FOCUS_VERSION_CONFLICT = 'FOCUS_VERSION_CONFLICT';

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The LIVE pomodoro: one server-held row per person, so a phone, a laptop and a
 * chat bot render the same timer and none of them ticks (docs/BOT.md).
 *
 * The row records ACTIONS only and `deriveFocusNow` reads it forward, so a
 * mutation applies to what the row MEANS at this instant rather than to what it
 * last recorded. Every write is then compare-and-set on `version`: three devices
 * and a bot can hold this timer at once, and the loser of a race is TOLD rather
 * than applied.
 */
@Injectable()
export class FocusService {
  constructor(
    private readonly state: FocusStateRepository,
    @Optional() @Inject(USER_CUE_SINK) private readonly cues?: UserCueSink,
  ) {}

  /** Through {@link USER_CUE_SINK} and not the local SSE hub: the chat adapter
   *  is its own container and redraws its focus card off the bus, so a cue that
   *  reached only the sockets held here would leave that card frozen. */
  private changed(userId: string): void {
    this.cues?.emitToUser(userId, { type: 'focus.changed' });
  }

  /** The 409 a stale writer gets. Its body is a FRESH read, not the row we came
   *  in on: re-rendering from what the winner wrote is the only response that
   *  ends the conflict, since a retry on the same version loses forever. */
  private async conflict(userId: string): Promise<never> {
    throw new ConflictException({
      code: FOCUS_VERSION_CONFLICT,
      message: 'That timer moved before this change landed.',
      state: await this.state.get(userId),
    });
  }

  /** A stale row is returned like any other, never swept: `DerivedFocus.stale`
   *  exists so a surface can ask "still going?", and deleting it here would
   *  answer that on the person's behalf. */
  get(userId: string): Promise<LiveFocusSession | null> {
    return this.state.get(userId);
  }

  private async live(userId: string): Promise<LiveFocusSession> {
    const row = await this.state.get(userId);
    if (!row) throw new NotFoundException('No live focus session');
    return row;
  }

  /**
   * Begin a run. An existing timer refuses, so a second device can ASK before it
   * throws away what the first is doing; `replace` is that question already
   * answered and abandons the standing timer recording NOTHING — it is the Reset
   * gesture, not a stop, and a half-run filed as a session inflates every stat.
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
    // Null covers both "one was already running" and the race where another
    // caller created one behind us, so there is no pre-check to keep in step.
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

  /** Every mutation funnels through here so the CAS cannot be forgotten on one
   *  path. Null means a version mismatch OR a row that has since vanished —
   *  from the caller's side the same fact, so both answer 409. */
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
   * Hold the current phase, keeping its remainder. Clearing `phaseEndsAt` is
   * what "paused" MEANS structurally (`LiveFocusSession`): a pause that only
   * rewrote the label leaves a deadline standing that the next reader counts
   * down.
   */
  async pause(userId: string, version: number): Promise<LiveFocusSession> {
    const row = await this.live(userId);
    // One clock read per mutation — the instant the state is derived at and the
    // instant it is stamped with must be the same one.
    const at = Date.now();
    const now = deriveFocusNow(row, at);
    // No change to make, but a caller on a stale version is still refused: this
    // must not read to them as proof their view was current.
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
   * Re-point a running timer at (or away from) what it is for: absent leaves the
   * field, an explicit `null` REMOVES it. The phase columns are untouched — a
   * retarget makes no claim about the clock.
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
   * End the run. `finish` files what was completed, `abandon` throws it away —
   * and a finish with no COMPLETED interval also files nothing, because a
   * stopwatch stopped at four minutes is not a pomodoro and inventing one
   * inflates every stat that reads those rows.
   *
   * Record and delete are one version-guarded transaction in the repository,
   * which is what makes a double stop safe: the second press holds a version
   * that no longer exists and writes nothing rather than filing twice.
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
            // The instant the intervals were counted at, so a session can never
            // be filed as ending before the last one it claims.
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
    // The guarded delete runs even with nothing to record, so an abandon cannot
    // slip past the CAS through an unguarded erase.
    if (!out) await this.conflict(userId);
    this.changed(userId);
    return out as StopFocusResponse;
  }
}
