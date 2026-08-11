import { describe, expect, it } from "vitest";
import { FocusStateRepository } from "./focus-state.repository";

/**
 * The live timer is the one row four surfaces hold at once — a phone, a laptop,
 * a widget and a chat bot — so every write here is a race by construction, and
 * the two failures worth engineering against are both silent:
 *
 *  - **A stale write winning.** A device that has had the timer on screen for
 *    ten minutes must not be able to pause a phase that already turned over.
 *    Every mutation is compare-and-set on `version`, and the loser is TOLD
 *    (`null` → 409 with the fresh state) rather than quietly applied.
 *  - **A double stop recording twice.** Two taps, or one retried request, must
 *    produce one `focus_session`. The version check and the record live in the
 *    same transaction, so the second attempt writes nothing at all.
 *
 * **The SurrealQL was verified against the pinned engine
 * (surrealdb/surrealdb:v3.1.3), not just asserted here.** Confirmed on a real
 * database: a guarded `UPDATE type::record(…) … WHERE version = $expected
 * RETURN AFTER` applies and bumps atomically, and returns `[]` on a stale
 * version; `phaseEndsAt = NONE` ERASES the key rather than storing a null;
 * `UPSERT … CONTENT` replaces the whole row (so a replaced timer inherits no
 * `pausedFrom`); `CREATE type::record(…)` on an existing row errors; and a
 * `THROW` inside a transaction rolls back the statements around it — the CREATE
 * and the DELETE both vanished — while a transaction's results arrive one per
 * statement with BEGIN first.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

const LIVE = {
  startedAt: "2026-08-11T09:00:00.000Z",
  workMin: 25,
  breakMin: 5,
  phase: "work",
  phaseStartedAt: "2026-08-11T09:00:00.000Z",
  phaseEndsAt: "2026-08-11T09:25:00.000Z",
  completedIntervals: 1,
  version: 3,
  updatedAt: "2026-08-11T09:00:00.000Z",
};

/** Answers each query from a script, in order; an Error in the script is
 *  thrown the way the SDK throws a failed statement. */
function repo(script: unknown[]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      const next = script[i++];
      if (next instanceof Error) throw next;
      return next ?? [[]];
    },
  };
  return {
    r: new FocusStateRepository({ getDb: () => db as never } as never),
    calls,
  };
}

describe("FocusStateRepository.casUpdate — compare and set", () => {
  it("guards on the caller's version and bumps it in the same statement", async () => {
    const { r, calls } = repo([[[{ ...LIVE, version: 4, phase: "break" }]]]);
    const out = await r.casUpdate("u1", 3, { phase: "break" });
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("WHERE version = $expected");
    expect(sql).toContain("version = version + 1");
    expect(sql).toContain("updatedAt = $now");
    // One statement: there is no instant where the row carries a new phase
    // under an old version, which is the window a second writer sails through.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params.expected).toBe(3);
    expect(out?.version).toBe(4);
  });

  it("erases a cleared field with NONE, binding no value for it", async () => {
    const { r, calls } = repo([[[{ ...LIVE, phase: "paused", version: 4 }]]]);
    await r.casUpdate("u1", 3, {
      phase: "paused",
      phaseEndsAt: null,
      pausedFrom: "work",
      pausedRemainingSec: 600,
    });
    const call = calls[0];
    // `phaseEndsAt` ABSENT is what paused MEANS, so a stored null would not do:
    // the next reader would find a deadline beside a paused label.
    expect(call?.sql).toContain("phaseEndsAt = NONE");
    expect(call?.params).not.toHaveProperty("f_phaseEndsAt");
    expect(call?.params.f_pausedFrom).toBe("work");
    expect(call?.params.f_pausedRemainingSec).toBe(600);
  });

  it("returns null when the version has moved on", async () => {
    // The engine matched nothing — somebody else's write landed first. The
    // caller answers 409 with the fresh state rather than applying this one.
    const { r } = repo([[[]]]);
    expect(await r.casUpdate("u1", 3, { phase: "break" })).toBeNull();
  });

  it("writes only the fields it names, from a fixed list", async () => {
    const { r, calls } = repo([[[LIVE]]]);
    await r.casUpdate("u1", 3, {
      todoId: "t1",
      // A key outside the allowlist must not reach the statement: the SET
      // clause is built from THIS repository's names, never the caller's.
      version: 99,
      user: "someone-else",
    } as never);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("todoId = $f_todoId");
    expect(sql).not.toContain("user =");
    expect(sql).not.toContain("$f_version");
    expect(calls[0]?.params).not.toHaveProperty("f_user");
  });
});

describe("FocusStateRepository.createFor — one timer, or a straight answer", () => {
  it("returns null when a timer is already running", async () => {
    // Detected by RE-READING rather than by matching the engine's wording: the
    // row's existence is the fact, and it is the same fact in every version.
    const { r } = repo([new Error("Database record already exists"), [[LIVE]]]);
    expect(await r.createFor("u1", LIVE as never)).toBeNull();
  });

  it("rethrows a real failure rather than reporting a busy timer", async () => {
    const { r } = repo([new Error("Connection refused"), [[]]]);
    await expect(r.createFor("u1", LIVE as never)).rejects.toThrow(
      "Connection refused",
    );
  });

  it("replaces with CONTENT, so nothing of the old timer survives", async () => {
    const { r, calls } = repo([[[]], [[LIVE]]]);
    await r.createFor("u1", LIVE as never, { replace: true });
    // A MERGE would leave a displaced timer's `pausedFrom` standing beside a
    // running phase — an invariant break written by the replacement itself.
    expect(calls[0]?.sql).toContain("UPSERT");
    expect(calls[0]?.sql).toContain("CONTENT $row");
    expect(calls[0]?.sql).not.toContain("MERGE");
  });
});

describe("FocusStateRepository.stopAndRecord — end it once", () => {
  /** Results the way the engine answers: one per statement, BEGIN first. */
  const answer = (createIdx: number, row: unknown) => {
    const res: unknown[] = Array(createIdx + 3).fill(null);
    res[createIdx] = [row];
    return res;
  };

  const SESSION = {
    startedAt: "2026-08-11T09:00:00.000Z",
    workMin: 25,
    breakMin: 5,
    completedIntervals: 2,
  };

  it("checks the version, records, and deletes in one transaction", async () => {
    const { r, calls } = repo([
      answer(3, { id: "fs1", ...SESSION, user: "u1" }),
    ]);
    const out = await r.stopAndRecord("u1", 3, SESSION);
    const sql = calls[0]?.sql ?? "";
    expect(sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    expect(sql).toContain("WHERE version = $expected");
    expect(sql).toContain("CREATE focus_session CONTENT $session;");
    expect(sql).toContain("DELETE type::record('focus_state', $uid);");
    expect(out?.recorded?.completedIntervals).toBe(2);
  });

  it("writes no session at all when there is nothing worth keeping", async () => {
    // An abandon, or a finish with no completed interval: a stopwatch stopped
    // at four minutes is not a pomodoro, and recording one inflates every stat.
    const { r, calls } = repo([[null, null, null, null]]);
    const out = await r.stopAndRecord("u1", 3, null);
    expect(calls[0]?.sql).not.toContain("focus_session");
    expect(out).toEqual({});
  });

  it("returns null on version skew, so a double stop cannot double-record", async () => {
    // The THROW rolled the transaction back: no session was written, and the
    // timer is still standing for whoever holds the current version.
    const { r } = repo([new Error("An error occurred: focus_version_skew")]);
    expect(await r.stopAndRecord("u1", 2, SESSION)).toBeNull();
  });

  it("lets a real database failure through", async () => {
    const { r } = repo([new Error("Connection refused")]);
    await expect(r.stopAndRecord("u1", 3, SESSION)).rejects.toThrow(
      "Connection refused",
    );
  });
});
