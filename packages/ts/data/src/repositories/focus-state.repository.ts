import { FocusSession, LiveFocusSession } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { resultCarrying, runQuery } from "../internal/query";

/** The one clock this file reads — a stamp written onto a row IS a wall-clock
 *  read, the rule `todos.repository.ts` states in full. */
const nowIso = () => new Date().toISOString();

/** Wrap a batch so it applies all-or-nothing (see {@link FocusStateRepository.stopAndRecord}). */
const atomically = (stmts: readonly string[]): string =>
  ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n");

/**
 * The binding {@link FocusStateRepository.stopAndRecord} passes the finished
 * session under.
 *
 * `$sess` and NOT `$session`: `session` is a PROTECTED variable name in
 * SurrealDB, alongside `auth`, `token` and `access`, and binding it rejects the
 * statement outright with `"'session' is a protected variable and cannot be
 * set"`.
 */
const SESSION_BINDING = "sess";

/**
 * The fields a live-timer write may move. Absent leaves the stored value alone;
 * `null` REMOVES.
 *
 * The removal is structural: `phaseEndsAt` ABSENT is what "paused" MEANS (see
 * `LiveFocusSession`), so a pause that merely overwrote the label would leave a
 * deadline standing and the next reader would count down to it. It is spelled
 * `NONE` in the statement, since `NONE` is a SurrealQL literal that cannot ride
 * in a binding.
 *
 * `version` and `updatedAt` are NOT here: {@link FocusStateRepository.casUpdate}
 * derives them from the write itself.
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
 * The record id IS the user id, so "two timers at once" is a state the storage
 * cannot represent. The `user` COLUMN is written anyway, so the purge reaches
 * the row by predicate like every other user-owned table.
 *
 * **Every mutation is COMPARE-AND-SET on `version`.** Three devices and a bot
 * can hold the same timer on screen, and the loser of a race must be TOLD rather
 * than have its stale idea of the phase applied: a write carries the version it
 * rendered, the guard matches or the write does nothing, and `null` comes back
 * for the caller to answer 409 with the fresh state.
 */
export class FocusStateRepository extends BaseRepository {
  protected tableName = "focus_state";

  /**
   * Every statement in this file goes through `runQuery`, which is where the
   * conflict retry lives.
   *
   * Matching the engine's conflict wording on the thrown error CANNOT work here:
   * `db.query()` rejects with only the FIRST statement's error, and for a
   * `BEGIN … COMMIT` batch that is always the generic "failed transaction" line,
   * while the retryable wording sits on the COMMIT the client never sees.
   * `internal/query.ts` reads the per-statement responses instead.
   */
  private run(
    sql: string,
    params: Record<string, unknown>,
  ): Promise<unknown[]> {
    return runQuery(this.db, sql, params);
  }

  async get(userId: string): Promise<LiveFocusSession | null> {
    const [rows] = await this.run(
      `SELECT * FROM type::record('focus_state', $uid);`,
      { uid: userId },
    );
    const parsed = LiveFocusSession.safeParse(
      this.plain((rows as unknown[])?.[0]),
    );
    return parsed.success ? parsed.data : null;
  }

  /**
   * Begin a run.
   *
   * `null` when a timer is ALREADY running, so the caller can answer
   * `FOCUS_ALREADY_ACTIVE` and offer to replace it. Detected by RE-READING
   * rather than by matching the engine's "already exists" wording, which changes
   * between versions where the row's existence does not.
   *
   * `replace` UPSERTs with `CONTENT`, writing the whole row, so a replaced timer
   * cannot inherit a `pausedFrom` from the one it displaced the way a MERGE
   * would let it.
   */
  async createFor(
    userId: string,
    session: LiveFocusSession,
    opts?: { replace?: boolean },
  ): Promise<LiveFocusSession | null> {
    const row = { ...session, user: userId };
    if (opts?.replace) {
      await this.run(`UPSERT type::record('focus_state', $uid) CONTENT $row;`, {
        uid: userId,
        row,
      });
      return this.get(userId);
    }
    try {
      await this.run(`CREATE type::record('focus_state', $uid) CONTENT $row;`, {
        uid: userId,
        row,
      });
    } catch (e) {
      if (await this.get(userId)) return null;
      throw e;
    }
    return this.get(userId);
  }

  /**
   * Apply a change, but only to the version the caller was looking at.
   *
   * ONE statement, so no instant exists where a row carries a new phase under an
   * old version — exactly the window a second writer would sail through.
   *
   * `null` on version skew, INCLUDING when there is no live timer at all: both
   * are the same answer to the caller, that what they hold is not what is
   * stored.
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
    const [rows] = await this.run(
      `UPDATE type::record('focus_state', $uid) SET ${assigns.join(", ")}
        WHERE version = $expected RETURN AFTER;`,
      params,
    );
    const parsed = LiveFocusSession.safeParse(
      this.plain((rows as unknown[])?.[0]),
    );
    return parsed.success ? parsed.data : null;
  }

  /**
   * End the run, and write down what it was worth — in one indivisible act.
   *
   * The three steps are a single fact: the timer was at THIS version, it
   * produced THIS session, and it is now over. Split across statements that each
   * commit alone, a crash in the middle either records a session whose timer is
   * still running — so the next stop records it again — or deletes a timer whose
   * session was never written. Record and delete are gated on the SAME version
   * check, so a double-stop CANNOT double-record: the second holds a version
   * that no longer exists. Verified against the pinned engine, stopping twice
   * leaves exactly one `focus_session` row.
   *
   * Skew is reported as a VALUE the transaction returns, never a thrown
   * sentinel, for the reason {@link run} gives.
   *
   * `recorded: null` when there is nothing worth keeping — an abandon, or a
   * finish with no completed interval — and the transaction is then just the
   * guarded delete.
   */
  async stopAndRecord(
    userId: string,
    expectedVersion: number,
    recorded: Omit<FocusSession, "id"> | null,
  ): Promise<{ recorded?: FocusSession } | null> {
    const stmts = [
      `LET $live = (SELECT version FROM type::record('focus_state', $uid) WHERE version = $expected);`,
      `LET $ok = array::len($live) > 0;`,
      // Both writes hang off `$ok`. The LET-around-IF form is what CAPTURES the
      // CREATE's result for the closing `RETURN`; a bare `IF … { CREATE … };`
      // runs fine, it just produces nothing a later statement can name.
      ...(recorded
        ? [
            `LET $made = (IF $ok { CREATE focus_session CONTENT $${SESSION_BINDING} } ELSE { [] });`,
          ]
        : [`LET $made = [];`]),
      `LET $gone = (IF $ok { DELETE type::record('focus_state', $uid) } ELSE { [] });`,
      `RETURN { ok: $ok, recorded: $made };`,
    ];
    const results = await this.run(atomically(stmts), {
      uid: userId,
      expected: expectedVersion,
      ...(recorded ? { [SESSION_BINDING]: { ...recorded, user: userId } } : {}),
    });
    const out = resultCarrying(results, "ok");
    if (!out) {
      throw new Error("Focus stop returned an unrecognized result");
    }
    if (out.ok !== true) return null;
    if (!recorded) return {};
    const made = out.recorded;
    const parsed = FocusSession.safeParse(
      this.plain(Array.isArray(made) ? made[0] : made),
    );
    // A session the engine wrote but we could not parse is still WRITTEN, so
    // reporting a failure would invite a retry that records a second copy.
    return parsed.success ? { recorded: parsed.data } : {};
  }

  /** Drop the live timer outright — the UNGUARDED erase, for paths that own the
   *  decision already. Ordinary stops go through {@link stopAndRecord}, so
   *  nothing is lost silently. */
  async delete(userId: string): Promise<void> {
    await this.run(`DELETE type::record('focus_state', $uid);`, {
      uid: userId,
    });
  }
}
