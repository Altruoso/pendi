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
 * **These fakes answer in the shape the SDK really answers in**, and that is
 * not a detail: an earlier revision faked `new Error("An error occurred:
 * focus_version_skew")`, which no engine has ever produced. `db.query()` rejects
 * with only the FIRST statement's error, so a sentinel thrown inside a
 * transaction arrives as a generic line and the branch reading it was dead. The
 * same fiction hid a second, larger bug: the recorded stop bound `$session`, a
 * PROTECTED SurrealDB variable, so every stop that had something to record
 * failed outright. Both are asserted below against the real shapes.
 *
 * **Verified against the pinned engine (surrealdb/surrealdb:v3.1.3) with the
 * pinned SDK (2.0.3).** Confirmed on a real database: binding `$session` fails
 * with "'session' is a protected variable and cannot be set"; a guarded
 * `UPDATE … WHERE version = $expected RETURN AFTER` applies and bumps
 * atomically and returns `[]` on a stale version; `phaseEndsAt = NONE` ERASES
 * the key; `UPSERT … CONTENT` replaces the whole row; a conditional write is
 * accepted inside a transaction only in the `LET $x = (IF … { … })` form; and
 * stopping the SAME timer twice leaves exactly ONE `focus_session` row, the
 * second attempt answering `ok: false`.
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

/** One statement's answer, in the shape `.responses()` really returns. */
const ok = (result?: unknown) => ({ success: true, result });
const err = (message: string) => ({ success: false, error: { message } });

/** `script[i]` is the per-statement response list for the i-th query call. */
function repo(...script: unknown[][]) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      const responses = script[i++] ?? [ok([])];
      return { responses: async () => responses };
    },
  };
  return {
    r: new FocusStateRepository({ getDb: () => db as never } as never),
    calls,
  };
}

describe("FocusStateRepository.casUpdate — compare and set", () => {
  it("guards on the caller's version and bumps it in the same statement", async () => {
    const { r, calls } = repo([ok([{ ...LIVE, version: 4, phase: "break" }])]);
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
    const { r, calls } = repo([ok([{ ...LIVE, phase: "paused", version: 4 }])]);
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
    const { r } = repo([ok([])]);
    expect(await r.casUpdate("u1", 3, { phase: "break" })).toBeNull();
  });

  it("writes only the fields it names, from a fixed list", async () => {
    const { r, calls } = repo([ok([LIVE])]);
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
    const { r } = repo([err("Database record already exists")], [ok([LIVE])]);
    expect(await r.createFor("u1", LIVE as never)).toBeNull();
  });

  it("rethrows a real failure rather than reporting a busy timer", async () => {
    const { r } = repo([err("Connection refused")], [ok([])]);
    await expect(r.createFor("u1", LIVE as never)).rejects.toThrow(
      "Connection refused",
    );
  });

  it("replaces with CONTENT, so nothing of the old timer survives", async () => {
    const { r, calls } = repo([ok([])], [ok([LIVE])]);
    await r.createFor("u1", LIVE as never, { replace: true });
    // A MERGE would leave a displaced timer's `pausedFrom` standing beside a
    // running phase — an invariant break written by the replacement itself.
    expect(calls[0]?.sql).toContain("UPSERT");
    expect(calls[0]?.sql).toContain("CONTENT $row");
    expect(calls[0]?.sql).not.toContain("MERGE");
  });
});

describe("FocusStateRepository.stopAndRecord — end it once", () => {
  const SESSION = {
    startedAt: "2026-08-11T09:00:00.000Z",
    workMin: 25,
    breakMin: 5,
    completedIntervals: 2,
  };
  const answered = (payload: unknown) => [ok(), ok(payload), ok()];

  it("never binds $session, which SurrealDB refuses outright", async () => {
    // `session` is a PROTECTED variable name (with `auth`, `token`, `access`).
    // Binding it rejects the statement, so every recorded stop failed — and the
    // old fake, which answered without looking at the bindings, said nothing.
    const { r, calls } = repo(
      answered({ ok: true, recorded: [{ id: "fs1", ...SESSION, user: "u1" }] }),
    );
    await r.stopAndRecord("u1", 3, SESSION);
    expect(calls[0]?.params).not.toHaveProperty("session");
    expect(calls[0]?.sql).not.toContain("$session");
    expect(calls[0]?.sql).toContain("CONTENT $sess");
    expect(calls[0]?.params.sess).toMatchObject({ user: "u1", workMin: 25 });
  });

  it("checks the version, records, and deletes in one transaction", async () => {
    const { r, calls } = repo(
      answered({ ok: true, recorded: [{ id: "fs1", ...SESSION, user: "u1" }] }),
    );
    const out = await r.stopAndRecord("u1", 3, SESSION);
    const sql = calls[0]?.sql ?? "";
    expect(sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    expect(sql).toContain("WHERE version = $expected");
    expect(sql).toContain("CREATE focus_session CONTENT $sess");
    expect(sql).toContain("DELETE type::record('focus_state', $uid)");
    // Both writes hang off the SAME guard, which is what makes a double stop
    // unable to record twice.
    expect(sql).toContain("IF $ok {");
    expect(out?.recorded?.completedIntervals).toBe(2);
  });

  it("reports skew as a returned value, never a thrown sentinel", async () => {
    // The bug this replaced: a THROWn sentinel never reaches the client, so the
    // skew branch was unreachable and a lost race surfaced as a hard failure.
    const { r, calls } = repo(answered({ ok: false, recorded: [] }));
    expect(await r.stopAndRecord("u1", 2, SESSION)).toBeNull();
    expect(calls[0]?.sql).not.toContain("THROW");
    expect(calls[0]?.sql).toContain("RETURN { ok: $ok");
  });

  it("writes no session at all when there is nothing worth keeping", async () => {
    // An abandon, or a finish with no completed interval: a stopwatch stopped
    // at four minutes is not a pomodoro, and recording one inflates every stat.
    const { r, calls } = repo(answered({ ok: true, recorded: [] }));
    const out = await r.stopAndRecord("u1", 3, null);
    expect(calls[0]?.sql).not.toContain("CREATE focus_session");
    expect(calls[0]?.params).not.toHaveProperty("sess");
    expect(out).toEqual({});
  });

  it("lets a real database failure through, with its real message", async () => {
    const { r } = repo([ok(), err("Connection refused")]);
    await expect(r.stopAndRecord("u1", 3, SESSION)).rejects.toThrow(
      "Connection refused",
    );
  });

  it("retries a stop another writer collided with", async () => {
    const CONFLICT = err(
      "Cannot COMMIT: Transaction conflict: Resource busy. This transaction can be retried",
    );
    const { r, calls } = repo(
      [ok(), CONFLICT],
      answered({ ok: true, recorded: [{ id: "fs1", ...SESSION, user: "u1" }] }),
    );
    const out = await r.stopAndRecord("u1", 3, SESSION);
    expect(calls).toHaveLength(2);
    expect(out?.recorded?.workMin).toBe(25);
  });
});
