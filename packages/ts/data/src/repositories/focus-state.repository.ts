import { FocusSession, LiveFocusSession } from "@pendi/types";
import { BaseRepository } from "../base.repository";

/** The one clock this file reads — a stamp written onto a row IS a wall-clock
 *  read, the rule `todos.repository.ts` states in full. */
const nowIso = () => new Date().toISOString();

/** Wrap a batch so it applies all-or-nothing (see {@link FocusStateRepository.stopAndRecord}). */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

/**
 * The sentinel {@link FocusStateRepository.stopAndRecord} throws INSIDE the
 * transaction to abort it.
 *
 * SurrealDB rolls a transaction back on a `THROW`, which is what makes "check
 * the version, then record, then delete" one indivisible act rather than three
 * hopeful ones. The string is ours, not the engine's, so matching on it is
 * exact — unlike matching on a vendor's phrasing, which changes between
 * versions.
 */
const VERSION_SKEW = "focus_version_skew";

/**
 * The fields a live-timer write may move, and the two shapes a value can take.
 *
 * `null` means REMOVE — and here that is structural rather than cosmetic:
 * `phaseEndsAt` absent is what "paused" MEANS (see `LiveFocusSession`'s
 * invariants), so a pause that merely overwrote the label would leave a
 * deadline standing beside it and the next reader would count down to it. The
 * clear is spelled `NONE` in the statement, the way `TrackerRepository.setSignal`
 * spells its own: `NONE` is a SurrealQL literal and cannot ride in a binding.
 *
 * Absent leaves the stored value alone. `version` and `updatedAt` are NOT here:
 * they are owned by {@link FocusStateRepository.casUpdate} and derived from the
 * write itself, never handed in.
 */
export type LiveFocusPatch = {
  phase?: LiveFocusSession["phase"];
  phaseStartedAt?: string;
  phaseEndsAt?: string | null;
  pausedFrom?: "work" | "break" | null;
  pausedRemainingSec?: number | null;
  completedIntervals?: number;
  todoId?: string | null;
  blockUid?: string | null;
};

/** The keys {@link FocusStateRepository.casUpdate} will write, as a fixed list:
 *  the SET clause is built from THESE names, never from the caller's, so an
 *  unexpected key is ignored rather than assembled into a statement. */
const SETTABLE = [
  "phase",
  "phaseStartedAt",
  "phaseEndsAt",
  "pausedFrom",
  "pausedRemainingSec",
  "completedIntervals",
  "todoId",
  "blockUid",
] as const satisfies readonly (keyof LiveFocusPatch)[];

/**
 * The LIVE focus timer — one row per person, and never more than one.
 *
 * The record id IS the user id (the `profile` / `dashboard` pattern), so "two
 * timers at once" is a state the storage cannot represent: no uniqueness check
 * to remember, no cleanup for the case where one leaked. The `user` column is
 * written anyway, so the purge reaches the row by predicate like every other
 * user-owned table (see purge.ts).
 *
 * Every mutation is COMPARE-AND-SET on `version`. Three devices and a bot can
 * hold the same timer on screen, and the loser of a race must be TOLD rather
 * than have its stale idea of the phase applied — so a write carries the
 * version it rendered, the guard either matches or the write does nothing, and
 * `null` comes back for the caller to answer with 409 plus the fresh state.
 */
export class FocusStateRepository extends BaseRepository {
  protected tableName = "focus_state";

  /**
   * Retry once on SurrealDB's optimistic-transaction conflict, the way
   * `NotificationRepository.upsertToken` does.
   *
   * A conflict means "somebody else committed while we were writing", which is
   * not an answer — and every write here is already guarded by `version`, so a
   * retry either finds the version it expected or reports skew honestly. Only
   * the engine's own conflict wording is retried; {@link VERSION_SKEW} and any
   * real failure go straight up.
   */
  private async once<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/can be retried|Transaction conflict/i.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 25 + Math.random() * 50));
      return run();
    }
  }

  async get(userId: string): Promise<LiveFocusSession | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('focus_state', $uid);`,
      { uid: userId },
    );
    const parsed = LiveFocusSession.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /**
   * Begin a run.
   *
   * Returns `null` when a timer is ALREADY running — the caller answers
   * `FOCUS_ALREADY_ACTIVE` and offers to replace it. That branch is detected by
   * re-reading rather than by matching the engine's "already exists" wording:
   * the row's existence is the fact we care about, and it is the same fact in
   * every SurrealDB version.
   *
   * `replace` is the user having answered that question. It UPSERTs with
   * `CONTENT`, which writes the whole row — so a replaced timer cannot inherit
   * a `pausedFrom` from the one it displaced, the way a MERGE would let it.
   *
   * Named `createFor` like every sibling (`TodoRepository`, `TrackerRepository`,
   * `RhythmRepository`) rather than `create`: `BaseRepository.create(data)`
   * already owns that name with a one-argument signature, and overriding it
   * user-first is a type error, not a style preference.
   */
  async createFor(
    userId: string,
    session: LiveFocusSession,
    opts?: { replace?: boolean },
  ): Promise<LiveFocusSession | null> {
    const row = { ...session, user: userId };
    if (opts?.replace) {
      await this.once(() =>
        this.db.query(
          `UPSERT type::record('focus_state', $uid) CONTENT $row;`,
          { uid: userId, row },
        ),
      );
      return this.get(userId);
    }
    try {
      await this.db.query(
        `CREATE type::record('focus_state', $uid) CONTENT $row;`,
        { uid: userId, row },
      );
    } catch (e) {
      if (await this.get(userId)) return null;
      throw e;
    }
    return this.get(userId);
  }

  /**
   * Apply a change, but only to the version the caller was looking at.
   *
   * ONE statement: the field writes, the version bump and the stamp land
   * together or not at all, guarded by the same predicate — so there is no
   * instant where a row carries a new phase under an old version, which is
   * exactly the window a second writer would sail through.
   *
   * `null` on a clearable field becomes `NONE` in the statement (erasing the
   * key outright, not storing a null), because for `phaseEndsAt` the ABSENCE is
   * the meaning. Returns `null` on version skew — including when there is no
   * live timer at all, which is the same answer to the caller: what you are
   * holding is not what is stored.
   */
  async casUpdate(
    userId: string,
    expectedVersion: number,
    next: LiveFocusPatch,
  ): Promise<LiveFocusSession | null> {
    const assigns: string[] = [];
    const params: Record<string, unknown> = {
      uid: userId,
      expected: expectedVersion,
      now: nowIso(),
    };
    for (const key of SETTABLE) {
      const value = next[key];
      if (value === undefined) continue;
      if (value === null) {
        assigns.push(`${key} = NONE`);
        continue;
      }
      params[`f_${key}`] = value;
      assigns.push(`${key} = $f_${key}`);
    }
    assigns.push("version = version + 1", "updatedAt = $now");
    const [rows] = await this.once(() =>
      this.db.query<[unknown[]]>(
        `UPDATE type::record('focus_state', $uid) SET ${assigns.join(", ")}
          WHERE version = $expected RETURN AFTER;`,
        params,
      ),
    );
    const parsed = LiveFocusSession.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /**
   * End the run, and write down what it was worth — in one indivisible act.
   *
   * The three steps are a single fact about the timer: it was at THIS version,
   * it produced THIS session, and it is now over. Split across statements that
   * each commit alone, a crash in the middle either records a session whose
   * timer is still running (so the next stop records it again) or deletes a
   * timer whose session was never written. The version check aborts the whole
   * transaction with {@link VERSION_SKEW} when it fails, so a double-stop — two
   * devices, or a retried request — CANNOT double-record: the second one holds
   * a version that no longer exists and writes nothing at all.
   *
   * Pass `null` for `recorded` when there is nothing worth keeping (an abandon,
   * or a finish with no completed interval); then no `focus_session` statement
   * is included at all, and the transaction is just the guarded delete.
   *
   * Returns `null` on skew. On success, `recorded` carries the session that was
   * written, or is absent when none was.
   */
  async stopAndRecord(
    userId: string,
    expectedVersion: number,
    recorded: Omit<FocusSession, "id"> | null,
  ): Promise<{ recorded?: FocusSession } | null> {
    const stmts = [
      `LET $live = (SELECT version FROM type::record('focus_state', $uid) WHERE version = $expected);`,
      `IF array::len($live) = 0 { THROW '${VERSION_SKEW}'; };`,
      ...(recorded ? [`CREATE focus_session CONTENT $session;`] : []),
      `DELETE type::record('focus_state', $uid);`,
    ];
    // BEGIN answers first, so statement `i` lands at `i + 1`; the CREATE is
    // second-to-last whenever it is there at all.
    const createIdx = recorded ? stmts.length - 1 : -1;
    try {
      const res = await this.once(() =>
        this.db.query<unknown[]>(atomically(stmts), {
          uid: userId,
          expected: expectedVersion,
          ...(recorded ? { session: { ...recorded, user: userId } } : {}),
        }),
      );
      if (!recorded) return {};
      const rows = res[createIdx];
      const parsed = FocusSession.safeParse(
        this.plain(Array.isArray(rows) ? rows[0] : rows),
      );
      // A session the engine wrote but we could not parse is still WRITTEN; the
      // stop succeeded, and reporting it as a failure would invite a retry that
      // records a second copy.
      return parsed.success ? { recorded: parsed.data } : {};
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes(VERSION_SKEW)) return null;
      throw e;
    }
  }

  /** Drop the live timer outright — the unguarded erase, for the paths that
   *  own the decision already (account deletion, an admin sweep). Ordinary
   *  stops go through {@link stopAndRecord} so nothing is lost silently. */
  async delete(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('focus_state', $uid);`, {
      uid: userId,
    });
  }
}
