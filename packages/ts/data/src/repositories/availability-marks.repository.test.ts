import { describe, expect, it } from "vitest";
import { AvailabilityMarksRepository } from "./availability-marks.repository";

/**
 * Availability marks went from one row per user per day — a row whose RECORD ID
 * was the composite `[user, date]` — to many, each addressed by an opaque id.
 * Rows of the old shape exist in production and must stay readable, editable
 * and deletable through the new id-addressed API forever, because nothing
 * migrates them.
 *
 * That claim is the risky part of this change, so it is not asserted here, it
 * is exercised: the fake below models storage with BOTH id shapes in it, and
 * every round trip runs list → take the token the repository handed out →
 * write through that token → check the right row (and only the right row)
 * moved.
 *
 * WHAT THE FAKE MODELS, precisely — the four SurrealDB behaviours this
 * repository leans on, and nothing else:
 *
 *   1. `meta::id(id)` yields a record's id part verbatim: a string for an
 *      ordinary record id, an ARRAY for a composite one. That is the behaviour
 *      `BaseRepository.plain` already documents and relies on.
 *   2. `=` compares values structurally, so an array id equals a bound array
 *      of the same elements.
 *   3. A multi-statement query commits each statement SEPARATELY unless it is
 *      wrapped in `BEGIN TRANSACTION; … COMMIT TRANSACTION;`. The fake refuses
 *      an unwrapped batch that writes more than once, and applies a wrapped one
 *      to a copy that only replaces the table at COMMIT — so `failAfterWrites`
 *      below can kill a batch halfway and the test can check what survived,
 *      instead of a comment claiming nothing would be lost.
 *   4. A statement filters by exactly the predicates it carries and no others.
 *      `matches` reads every one of them — `user` as much as `date` and the id
 *      — out of the emitted SQL, so a statement that drops a clause loses that
 *      filtering here as well. This is what lets the cross-user tests below be
 *      an attack rather than a restatement of the fake's own manners.
 *
 * WHAT IT CANNOT PROVE: that a given SurrealDB build implements those the way we
 * say. It is a model, not the engine. So the SQL the repository emits is ALSO
 * pinned by text below — if someone changes the projection to `meta::id` and
 * leaves the predicate on something else, the pin fails even though the model
 * would happily keep agreeing with itself. The text pins carry one guard the
 * model provably cannot: the per-row drop inside `saveWindow` addresses ids that
 * came from the CALLER's own read, so no reachable input makes its `user = $uid`
 * observable. It is pinned by text precisely because it cannot be attacked.
 */

// ── A tiny model of the availability_mark table ──────────────────────────────

type Rid = string | [string, string];
type Stored = {
  rid: Rid;
  user: string;
  date: string;
  start: string;
  end: string;
};

const deepEq = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((v, i) => deepEq(v, b[i]))
    : a === b;

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/**
 * Does a row satisfy this statement's WHERE clause? EVERY predicate — owner
 * included — is read out of the emitted SQL and applied only if the statement
 * carries it, so a statement that loses a clause loses it here too.
 *
 * The owner clause is the one that matters most and the one easiest to model
 * wrongly. A fake that filtered by `user` unconditionally would report every
 * cross-user attack below as repelled even against a repository that had
 * dropped `user = $uid` entirely — the guard would be the fake's, not the
 * code's, and the tests claiming to attack it would be decorative. So it is
 * gated exactly like `date` and the id predicate: no clause in the SQL, no
 * filtering here.
 */
const matches = (sql: string, p: Record<string, unknown>, r: Stored) => {
  if (sql.includes("user IN $uids") && !(p.uids as string[]).includes(r.user)) {
    return false;
  }
  if (sql.includes("user = $uid") && r.user !== p.uid) return false;
  if (
    sql.includes("date >= $from") &&
    !(r.date >= (p.from as string) && r.date <= (p.to as string))
  ) {
    return false;
  }
  if (sql.includes("date = $date") && r.date !== p.date) return false;
  // The id predicate this statement carries, if any — read straight out of the
  // SQL, so the test evaluates the bindings the repository actually emitted
  // rather than bindings it assumed.
  const idm = /meta::id\(id\) = \$(\w+) OR meta::id\(id\) = \$(\w+)/.exec(sql);
  if (idm && !deepEq(r.rid, p[idm[1]]) && !deepEq(r.rid, p[idm[2]])) {
    return false;
  }
  return true;
};

function store(
  initial: Stored[],
  opts: {
    /** Kill the connection after this many statements have written, anywhere
     *  in the session — the torn-write that a transaction is supposed to make
     *  invisible. */
    failAfterWrites?: number;
  } = {},
) {
  const rows: Stored[] = initial.map((r) => ({ ...r }));
  const calls: Call[] = [];
  let seq = 0;
  let budget = opts.failAfterWrites ?? Number.POSITIVE_INFINITY;

  const select = (sql: string, p: Record<string, unknown>) =>
    // Exactly the projection `SELECT meta::id(id) AS id, user, date, start, end`
    // produces: the record id's id part under the name `id`.
    rows
      .filter((r) => matches(sql, p, r))
      .map((r) => ({
        id: r.rid,
        user: r.user,
        date: r.date,
        start: r.start,
        end: r.end,
      }));

  const remove = (into: Stored[], sql: string, p: Record<string, unknown>) => {
    for (let i = into.length - 1; i >= 0; i--) {
      if (matches(sql, p, into[i])) into.splice(i, 1);
    }
  };

  const isWrite = (stmt: string) =>
    /^(DELETE|CREATE|INSERT|UPSERT)\b/.test(stmt);

  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      const stmts = sql
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      const wrapped =
        (stmts[0] ?? "").startsWith("BEGIN TRANSACTION") &&
        (stmts[stmts.length - 1] ?? "").startsWith("COMMIT TRANSACTION");
      if (stmts.filter(isWrite).length > 1 && !wrapped) {
        throw new Error(
          "unwrapped multi-statement write: SurrealDB commits these one at a " +
            "time, so a failure between them leaves the day half-written.\n" +
            sql,
        );
      }
      // A wrapped batch works on a COPY that replaces the table only once
      // COMMIT is reached. An unwrapped one writes straight through, statement
      // by statement — which is exactly the difference being tested.
      const into = wrapped ? rows.map((r) => ({ ...r })) : rows;
      let out: unknown[] = [];
      for (const stmt of stmts) {
        // SELECTs read committed state; the repository never issues one inside
        // a transaction (its merge is computed in JS from an earlier read),
        // which is the isolation gap `saveWindow` documents.
        if (stmt.startsWith("SELECT")) out = select(stmt, params);
        else if (isWrite(stmt)) {
          if (budget-- <= 0) throw new Error("connection lost mid-batch");
          if (stmt.startsWith("DELETE")) remove(into, stmt, params);
          else {
            const c = params[/\$(c\d+)/.exec(stmt)?.[1] ?? ""] as Omit<
              Stored,
              "rid"
            >;
            // A fresh row gets an ordinary random record id — alphanumeric, as
            // SurrealDB's generated ids are, so it can never look legacy.
            into.push({ rid: `mk${(seq++).toString(36)}abc`, ...c });
          }
        }
      }
      if (wrapped) rows.splice(0, rows.length, ...into);
      return [out];
    },
  };
  return {
    rows,
    calls,
    repo: new AvailabilityMarksRepository({ getDb: () => db as never }),
  };
}

const LEGACY: Stored = {
  rid: ["u1", "2026-08-01"],
  user: "u1",
  date: "2026-08-01",
  start: "09:00",
  end: "12:00",
};
const MODERN: Stored = {
  rid: "01jabcxyz",
  user: "u1",
  date: "2026-08-02",
  start: "14:00",
  end: "16:00",
};

// ── Reading: both id shapes come back as a token ─────────────────────────────

describe("both live id shapes read back as an opaque token", () => {
  it("projects the record id through meta::id", async () => {
    const { calls, repo } = store([LEGACY, MODERN]);
    await repo.listByUsers(["u1"], "2026-08-01", "2026-08-03");
    expect(calls[0].sql).toContain("meta::id(id) AS id");
  });

  it("joins a legacy composite id, and passes an ordinary one straight through", async () => {
    const { repo } = store([LEGACY, MODERN]);
    const marks = await repo.listByUsers(["u1"], "2026-08-01", "2026-08-03");
    expect(marks.map((m) => m.id)).toEqual(["u1:2026-08-01", "01jabcxyz"]);
    expect(marks[0]).toEqual({
      id: "u1:2026-08-01",
      user: "u1",
      date: "2026-08-01",
      start: "09:00",
      end: "12:00",
    });
  });

  it("returns only the users it was asked for, and only inside the window", async () => {
    // `listByUsers` is the shared-graph read: one query for me plus a friend, or
    // for a circle's members, and the ONLY thing deciding whose days come back
    // is `user IN $uids`. Every other test of this method happens to ask for
    // every user it stored, which would let that clause disappear unnoticed — so
    // this one stores a row it must NOT see. Drop the owner clause and u2's day
    // arrives in u1's graph; drop the date range and the far-off row does.
    const { calls, repo } = store([
      LEGACY, // u1, 2026-08-01 — the only row this read may return
      { ...LEGACY, rid: ["u2", "2026-08-01"], user: "u2" },
      { ...MODERN, rid: "01jfaroff", date: "2026-09-01" },
    ]);
    const marks = await repo.listByUsers(["u1"], "2026-08-01", "2026-08-03");
    expect(marks).toEqual([
      {
        id: "u1:2026-08-01",
        user: "u1",
        date: "2026-08-01",
        start: "09:00",
        end: "12:00",
      },
    ]);
    expect(calls[0].sql).toContain("user IN $uids");
  });

  it("returns distinct tokens for distinct rows, across both shapes", async () => {
    // Injectivity is what makes the token safe to address a row with: a legacy
    // token is unique per (user, date) — one row each, by the old record id —
    // and an ordinary one is unique by construction. The two can't collide
    // either: a generated record id has no colon in it.
    const { repo } = store([
      LEGACY,
      MODERN,
      { ...LEGACY, rid: ["u2", "2026-08-01"], user: "u2" },
      { ...MODERN, rid: "01jzzz", start: "18:00", end: "19:00" },
    ]);
    const marks = await repo.listByUsers(
      ["u1", "u2"],
      "2026-08-01",
      "2026-08-03",
    );
    expect(new Set(marks.map((m) => m.id)).size).toBe(marks.length);
  });
});

// ── Deleting one window: the round trip, on every live branch ────────────────

describe("removeById round-trips the token it handed out", () => {
  it("pins the predicate the token is matched with", async () => {
    const { calls, repo } = store([MODERN]);
    await repo.removeById("u1", "01jabcxyz");
    // Same expression on both sides of the round trip: the read projects
    // `meta::id(id)`, the write matches `meta::id(id)`.
    expect(calls[0].sql).toContain("user = $uid");
    expect(calls[0].sql).toContain("(meta::id(id) = $t OR meta::id(id) = $l)");
  });

  it("deletes a legacy composite row through its token", async () => {
    const { rows, calls, repo } = store([LEGACY, MODERN]);
    const [legacy] = await repo.listByUsers(["u1"], "2026-08-01", "2026-08-03");
    await repo.removeById("u1", legacy.id);
    // The legacy branch reconstructs the ARRAY record id the row is stored
    // under; string equality alone would never have found it.
    expect(calls[1].params.l).toEqual(["u1", "2026-08-01"]);
    expect(rows).toEqual([MODERN]);
  });

  it("deletes an ordinary row through its token", async () => {
    const { rows, calls, repo } = store([LEGACY, MODERN]);
    const marks = await repo.listByUsers(["u1"], "2026-08-01", "2026-08-03");
    const modern = marks.find((m) => m.id === "01jabcxyz")!;
    await repo.removeById("u1", modern.id);
    expect(calls[1].params.l).toBeNull(); // not a legacy token, so no array
    expect(rows).toEqual([LEGACY]);
  });

  it("deletes nothing when the token names no window of yours", async () => {
    const { rows, repo } = store([LEGACY, MODERN]);
    await repo.removeById("u1", "01jnope");
    await repo.removeById("u1", "u1:2026-09-09");
    expect(rows).toEqual([LEGACY, MODERN]);
  });

  it("refuses to delete another user's window, legacy or not", async () => {
    const theirs: Stored[] = [
      { ...LEGACY, rid: ["u2", "2026-08-01"], user: "u2" },
      { ...MODERN, rid: "01jtheirs", user: "u2" },
    ];
    const { rows, repo } = store(theirs);
    const seen = await repo.listByUsers(["u2"], "2026-08-01", "2026-08-03");
    // u1 holds u2's tokens (the graph shows everyone's marks) and tries both.
    for (const m of seen) await repo.removeById("u1", m.id);
    expect(rows).toEqual(theirs);
  });
});

// ── Clearing a day: still there, still shape-agnostic ────────────────────────

describe("clearing a whole date", () => {
  it("addresses the date by column, so legacy and new rows both go", async () => {
    const { rows, calls, repo } = store([
      LEGACY,
      { ...LEGACY, rid: "01jsecond", start: "14:00", end: "15:00" },
      MODERN,
    ]);
    await repo.removeForDate("u1", "2026-08-01");
    expect(calls[0].sql).toContain("WHERE user = $uid AND date = $date");
    expect(calls[0].sql).not.toContain("type::record");
    expect(rows).toEqual([MODERN]);
  });

  it("leaves other users' days alone", async () => {
    const other: Stored = { ...LEGACY, rid: ["u2", "2026-08-01"], user: "u2" };
    const { rows, repo } = store([LEGACY, other]);
    await repo.removeForDate("u1", "2026-08-01");
    expect(rows).toEqual([other]);
  });
});

// ── Writing: many windows a day, always merged ───────────────────────────────

describe("saveWindow keeps a date canonical", () => {
  it("adds a second window on a date instead of replacing the first", async () => {
    const { repo } = store([MODERN]);
    const day = await repo.saveWindow("u1", {
      date: "2026-08-02",
      start: "18:00",
      end: "19:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([
      ["14:00", "16:00"],
      ["18:00", "19:00"],
    ]);
  });

  it("merges an overlapping draw into one window", async () => {
    const { repo } = store([LEGACY]); // 09:00–12:00
    const day = await repo.saveWindow("u1", {
      date: "2026-08-01",
      start: "11:00",
      end: "14:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([["09:00", "14:00"]]);
  });

  it("merges a merely touching draw too", async () => {
    const { repo } = store([LEGACY]);
    const day = await repo.saveWindow("u1", {
      date: "2026-08-01",
      start: "12:00",
      end: "14:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([["09:00", "14:00"]]);
  });

  it("re-draws the window an id names, and merges what it now touches", async () => {
    const { repo } = store([
      MODERN, // 14:00–16:00
      { ...MODERN, rid: "01jlater", start: "17:00", end: "18:00" },
    ]);
    const day = await repo.saveWindow("u1", {
      id: "01jabcxyz",
      date: "2026-08-02",
      start: "15:00",
      end: "17:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([["15:00", "18:00"]]);
  });

  it("re-draws a LEGACY window by its token, replacing the composite row", async () => {
    const { rows, repo } = store([LEGACY]);
    const [legacy] = await repo.listForUserDate("u1", "2026-08-01");
    const day = await repo.saveWindow("u1", {
      id: legacy.id,
      date: "2026-08-01",
      start: "10:00",
      end: "11:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([["10:00", "11:00"]]);
    // The composite row is gone — the legacy array id was addressable.
    expect(rows.some((r) => Array.isArray(r.rid))).toBe(false);
  });

  it("moves a window that is re-drawn onto another date, leaving no twin", async () => {
    const { rows, repo } = store([LEGACY]); // 2026-08-01, 09:00–12:00
    const [mark] = await repo.listForUserDate("u1", "2026-08-01");
    const day = await repo.saveWindow("u1", {
      id: mark.id,
      date: "2026-08-02",
      start: "09:00",
      end: "12:00",
    });
    expect(day.map((w) => [w.date, w.start, w.end])).toEqual([
      ["2026-08-02", "09:00", "12:00"],
    ]);
    // The row it came from is gone rather than duplicated — and it was the
    // LEGACY composite row, addressed across dates by its token.
    expect(rows.filter((r) => r.date === "2026-08-01")).toEqual([]);
  });

  it("treats an id that names nothing as a fresh draw, not a lost drag", async () => {
    const { repo } = store([MODERN]);
    const day = await repo.saveWindow("u1", {
      id: "01jvanished",
      date: "2026-08-02",
      start: "18:00",
      end: "19:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([
      ["14:00", "16:00"],
      ["18:00", "19:00"],
    ]);
  });

  it("keeps the id of a window the write did not touch", async () => {
    const { repo } = store([MODERN]);
    await repo.saveWindow("u1", {
      date: "2026-08-02",
      start: "18:00",
      end: "19:00",
    });
    const day = await repo.listForUserDate("u1", "2026-08-02");
    expect(day[0].id).toBe("01jabcxyz");
    expect(day[1].id).not.toBe("01jabcxyz");
  });

  it("writes nothing at all when the draw changes nothing", async () => {
    const { calls, repo } = store([MODERN]);
    await repo.saveWindow("u1", {
      id: "01jabcxyz",
      date: "2026-08-02",
      start: "14:00",
      end: "16:00",
    });
    expect(calls.filter((c) => !c.sql.startsWith("SELECT"))).toEqual([]);
  });

  it("treats an empty id as no id at all, and issues no unscoped delete for it", async () => {
    // `''` used to be read two ways in adjacent lines — absent when deciding
    // what to merge, present when deciding whether the window had MOVED — so a
    // save carrying one emitted a DELETE that was scoped by user but not by
    // date. It matched nothing, which is exactly what makes that kind of thing
    // survive: the guard keeping it harmless was the accidental one.
    const { calls, repo } = store([MODERN]);
    const day = await repo.saveWindow("u1", {
      id: "",
      date: "2026-08-02",
      start: "18:00",
      end: "19:00",
    });
    expect(day.map((w) => [w.start, w.end])).toEqual([
      ["14:00", "16:00"],
      ["18:00", "19:00"],
    ]);
    const deletes = calls
      .flatMap((c) => c.sql.split(";"))
      .map((s) => s.trim())
      .filter((s) => s.startsWith("DELETE"));
    expect(deletes.filter((s) => !s.includes("date = $date"))).toEqual([]);
  });

  it("refuses a draw covering nothing instead of deleting the window it names", async () => {
    // `mergeClockWindows` drops a window with `end <= start`, so with an id the
    // merge comes out empty and a method called "save" would silently DELETE
    // the row — a resize clamped to zero width destroying the user's window.
    // The request schema refuses it first, but this is a shared seam that both
    // tracks call directly, so the contract lives here too.
    const { rows, repo } = store([LEGACY]);
    const [mark] = await repo.listForUserDate("u1", "2026-08-01");
    await expect(
      repo.saveWindow("u1", {
        id: mark.id,
        date: "2026-08-01",
        start: "10:00",
        end: "10:00",
      }),
    ).rejects.toThrow(/covers nothing/);
    await expect(
      repo.saveWindow("u1", {
        date: "2026-08-01",
        start: "12:00",
        end: "11:00",
      }),
    ).rejects.toThrow(/covers nothing/);
    expect(rows).toEqual([LEGACY]);
  });

  it("scopes both deletes it can emit by user, not by id alone", async () => {
    // `removeById`, `removeForDate` and `purgeForUser` each have their scoping
    // pinned where they are tested; these two are the rest of the statements
    // that delete an availability row, and the only ones a refactor of
    // `saveWindow`'s statement builder would touch. One of them — the per-row
    // drop — is unattackable from outside: it addresses ids that came from the
    // caller's own read of the date, so removing its `user = $uid` changes
    // nothing any input can observe. Text is the only guard available for it,
    // so it gets text. (The move branch, which CAN be handed a token from
    // elsewhere, is attacked for real below.)
    const { calls, repo } = store([LEGACY]); // u1, 2026-08-01, 09:00–12:00
    await repo.saveWindow("u1", {
      id: "01jelsewhere", // names nothing here → the move branch fires
      date: "2026-08-01",
      start: "11:00",
      end: "14:00", // overlaps 09:00–12:00 → that row is dropped and replaced
    });
    const deletes = calls
      .flatMap((c) => c.sql.split(";"))
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter((s) => s.startsWith("DELETE"));
    expect(deletes).toEqual([
      "DELETE availability_mark WHERE user = $uid AND " +
        "(meta::id(id) = $mt OR meta::id(id) = $ml)",
      "DELETE availability_mark WHERE user = $uid AND date = $date AND " +
        "(meta::id(id) = $t0 OR meta::id(id) = $l0)",
    ]);
  });

  it("applies the whole re-merge in one transaction", async () => {
    const { calls, repo } = store([LEGACY]);
    await repo.saveWindow("u1", {
      date: "2026-08-01",
      start: "11:00",
      end: "14:00",
    });
    const write = calls.find((c) => c.sql.includes("CREATE"))!;
    expect(write.sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    expect(write.sql.trim().endsWith("COMMIT TRANSACTION;")).toBe(true);
  });

  it("loses nothing when the connection dies between the delete and the create", async () => {
    // The failure the transaction exists for. Extending 09:00–12:00 to
    // 09:00–14:00 is "drop the old row, create the merged one"; unwrapped, a
    // death in between leaves the day EMPTY, and nothing else stores a
    // hand-drawn mark, so it is gone for good. The fake commits a wrapped batch
    // only at COMMIT, so this asserts what survived rather than trusting the
    // wrapper's presence.
    const { rows, repo } = store([LEGACY], { failAfterWrites: 1 });
    await expect(
      repo.saveWindow("u1", {
        date: "2026-08-01",
        start: "11:00",
        end: "14:00",
      }),
    ).rejects.toThrow(/connection lost/);
    expect(rows).toEqual([LEGACY]);
  });

  it("never leaves two windows of one person over the same minute", async () => {
    // A pseudo-random sequence of drags, deletes and day-clears against one
    // date, asserting the stored invariant after every step. Deterministic
    // seed: a failure here is reproducible.
    let s = 12345;
    const next = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 0x100000000;
    };
    const clock = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const { rows, repo } = store([LEGACY]);
    for (let i = 0; i < 300; i++) {
      const day = await repo.listForUserDate("u1", "2026-08-01");
      const roll = next();
      if (roll < 0.12 && day.length) {
        await repo.removeById("u1", day[Math.floor(next() * day.length)].id);
      } else if (roll < 0.16) {
        await repo.removeForDate("u1", "2026-08-01");
      } else {
        const start = Math.floor(next() * 40) * 15 + 480;
        const span = (Math.floor(next() * 4) + 1) * 15;
        const editing = roll < 0.6 && day.length;
        await repo.saveWindow("u1", {
          ...(editing ? { id: day[Math.floor(next() * day.length)].id } : {}),
          date: "2026-08-01",
          start: clock(start),
          end: clock(start + span),
        });
      }
      const mine = rows
        .filter((r) => r.user === "u1" && r.date === "2026-08-01")
        .sort((a, b) => (a.start < b.start ? -1 : 1));
      for (let k = 0; k < mine.length; k++) {
        expect(mine[k].start < mine[k].end).toBe(true);
        // Disjoint AND non-touching, which is what "one bar per stretch" means.
        if (k > 0) expect(mine[k].start > mine[k - 1].end).toBe(true);
      }
    }
  });
});

// ── Someone else's token buys nothing ────────────────────────────────────────

describe("a write addressed with another user's token", () => {
  // The id used to CONTAIN the owner, so "whose window is this?" was answered
  // by the key itself. It is an opaque token now, and the graph hands every
  // viewer everyone else's tokens — so the only thing standing between a
  // viewer and someone else's day is the `user = $uid` clause on every
  // statement. That is worth attacking rather than asserting.
  const theirs = (): Stored[] => [
    { ...LEGACY, rid: ["u2", "2026-08-01"], user: "u2" },
    { ...MODERN, rid: "01jtheirs", user: "u2" },
  ];

  it("cannot re-draw their window: it lands on the caller's own day instead", async () => {
    const { rows, repo } = store(theirs());
    const seen = await repo.listByUsers(["u2"], "2026-08-01", "2026-08-03");
    for (const m of seen) {
      const day = await repo.saveWindow("u1", {
        id: m.id,
        date: m.date,
        start: "20:00",
        end: "21:00",
      });
      // The save is honoured — a stale or foreign id is a create, never a 404
      // that throws away the drag — but it creates a window for u1.
      expect(day.map((w) => [w.user, w.start, w.end])).toEqual([
        ["u1", "20:00", "21:00"],
      ]);
    }
    // …and u2's two rows are exactly as they were: not moved, not deleted.
    expect(rows.filter((r) => r.user === "u2")).toEqual(theirs());
  });

  it("cannot delete their window through the move branch either", async () => {
    // A re-draw onto a DIFFERENT date deletes the row the id names, which is
    // the one path in `saveWindow` that deletes something outside the date it
    // was handed — and the one delete INSIDE `saveWindow` whose id predicate a
    // token from another lane can reach, since the per-row drop beside it only
    // ever names ids that came from the caller's own read. (`removeById` is the
    // other delete a foreign token reaches; it is attacked in its own describe
    // above.) The modern token is what does the reaching: it is the row's
    // record id verbatim, so `meta::id(id) = $mt` matches u2's row and
    // `user = $uid` is the sole thing left refusing it.
    // (The legacy token is stopped a step earlier — `legacyRecordId` rebuilds
    // the array id from the CALLER's own user id, so `u2:2026-08-01` handed to
    // u1 reconstructs to nothing.) Both are tried; take the clause out and this
    // fails on the modern one.
    const { rows, repo } = store(theirs());
    const seen = await repo.listByUsers(["u2"], "2026-08-01", "2026-08-03");
    for (const m of seen) {
      await repo.saveWindow("u1", {
        id: m.id,
        date: "2026-08-09",
        start: "09:00",
        end: "10:00",
      });
    }
    expect(rows.filter((r) => r.user === "u2")).toEqual(theirs());
  });
});

describe("purging a user", () => {
  it("deletes by the user column, so no row is stranded by its id shape", async () => {
    const { calls, repo } = store([LEGACY, MODERN]);
    await repo.purgeForUser("u1");
    expect(calls[0].sql).toContain(
      "DELETE availability_mark WHERE user = $uid;",
    );
  });

  it("takes only that user's rows with it", async () => {
    // The account-deletion sweep runs unattended over the whole table, so its
    // `user = $uid` is the only thing between one person leaving and everyone
    // else's marks going with them. Attacked rather than pinned by text alone:
    // drop the clause and this test is left holding an empty table.
    const other: Stored = { ...MODERN, rid: "01jtheirs", user: "u2" };
    const { rows, repo } = store([LEGACY, MODERN, other]);
    await repo.purgeForUser("u1");
    expect(rows).toEqual([other]);
  });
});
