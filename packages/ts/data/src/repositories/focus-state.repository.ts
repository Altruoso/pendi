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
 * It is `$sess` and NOT `$session`, which is not a style choice: `session` is a
 * PROTECTED variable name in SurrealDB (alongside `auth`, `token` and `access`),
 * and binding it rejects the statement outright with
 * `"'session' is a protected variable and cannot be set"`. An earlier revision
 * used it, which meant every stop that had something to record failed — and
 * failed invisibly, because the tests faked the engine's answer rather than
 * asking it.
 */
const SESSION_BINDING = "sess";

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
   * Every statement in this file goes through `runQuery`, which is where the
   * conflict retry lives.
   *
   * An earlier revision had a local `once()` helper that tested `e.message`
   * against the engine's conflict wording. That was inert for the transaction it
   * existed to protect: `db.query()` rejects with only the FIRST statement's
   * error, and for a `BEGIN … COMMIT` batch that is always the generic "failed
   * transaction" line — while the retryable wording sits on the COMMIT, which
   * the client never saw. `internal/query.ts` reads the per-statement responses
   * instead, and carries the evidence.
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
   * The three steps are a single fact about the timer: it was at THIS version,
   * it produced THIS session, and it is now over. Split across statements that
   * each commit alone, a crash in the middle either records a session whose
   * timer is still running (so the next stop records it again) or deletes a
   * timer whose session was never written. Both the record and the delete are
   * gated on the SAME version check, so a double-stop — two devices, or a
   * retried request — CANNOT double-record: the second one holds a version that
   * no longer exists and writes nothing at all. Verified against the pinned
   * engine: stopping twice leaves exactly one `focus_session` row.
   *
   * The skew is reported as a VALUE the transaction returns, not a thrown
   * sentinel. An earlier revision threw one and matched it on the way out, which
   * could never work: `db.query()` rejects with only the first statement's
   * error, so the sentinel was invisible and every skew surfaced as an unrelated
   * failure (see `internal/query.ts`).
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
      `LET $ok = array::len($live) > 0;`,
      // Both writes hang off `$ok`. The LET-around-IF form is what lets the
      // CREATE's result be CAPTURED, which the closing `RETURN` hands back as
      // `recorded` — a bare `IF … { CREATE … };` statement runs perfectly well
      // inside a transaction, it just produces nothing a later statement can
      // name.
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
    // A session the engine wrote but we could not parse is still WRITTEN; the
    // stop succeeded, and reporting it as a failure would invite a retry that
    // records a second copy.
    return parsed.success ? { recorded: parsed.data } : {};
  }

  /** Drop the live timer outright — the unguarded erase, for the paths that
   *  own the decision already (account deletion, an admin sweep). Ordinary
   *  stops go through {@link stopAndRecord} so nothing is lost silently. */
  async delete(userId: string): Promise<void> {
    await this.run(`DELETE type::record('focus_state', $uid);`, {
      uid: userId,
    });
  }
}
