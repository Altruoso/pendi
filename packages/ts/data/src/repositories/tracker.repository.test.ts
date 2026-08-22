import { describe, expect, it } from "vitest";
import { TrackerRepository } from "./tracker.repository";

/**
 * A tracker's daily goal must be REMOVABLE, and the removal has to survive the
 * round trip — a bound tracker's goal is the denominator every comparison draws
 * that member against, so a number they stopped choosing keeps being shown to a
 * group.
 *
 * The clear is the house mechanism (`cohesion.repository.ts`): MERGE cannot
 * delete a key, so it stores a NULL and `plain()` strips NULLs on read. **Both
 * halves are asserted here**, because each is correct-looking alone and only the
 * pair works.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/** A stored tracker row as `SELECT *, meta::id(id) AS id` would return it. */
const row = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  name: "Water",
  source: "manual",
  createdAt: "2026-08-01T00:00:00.000Z",
  data: { counts: { "2026-08-01": 6 } },
  ...over,
});

function repo(results: unknown[][] = []) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return [results[i++] ?? []];
    },
  };
  return {
    r: new TrackerRepository({ getDb: () => db as never } as never),
    calls,
  };
}

const merged = (calls: Call[]) =>
  calls.find((c) => c.sql.includes("MERGE"))?.params.__data as
    | Record<string, unknown>
    | undefined;

describe("TrackerRepository.patch — the daily goal's three branches", () => {
  it("leaves the stored goal alone when target is absent", async () => {
    const { r, calls } = repo([[], [row({ target: 12, name: "Hydration" })]]);
    const out = await r.patch("u1", "t1", { name: "Hydration" });
    expect(merged(calls)).not.toHaveProperty("target");
    expect(out?.target).toBe(12);
  });

  it("sends an explicit null when the goal is cleared", async () => {
    const { r, calls } = repo([[], [row()]]);
    await r.patch("u1", "t1", { target: null });
    // Present AND null — the two things a dropped key cannot say.
    expect(merged(calls)).toHaveProperty("target");
    expect(merged(calls)?.target).toBeNull();
  });

  it("reads a nulled goal back as absent, not as null", async () => {
    // The second half. `plain()` must strip the stored NULL, or `Tracker.parse`
    // sees a null where it wants a number and the whole row fails to parse —
    // turning "clear the goal" into "the tracker disappeared".
    const { r } = repo([[], [row({ target: null })]]);
    const out = await r.patch("u1", "t1", { target: null });
    expect(out).not.toBeNull();
    expect(out?.target).toBeUndefined();
    expect(out?.name).toBe("Water");
  });

  it("replaces the goal with a number", async () => {
    const { r, calls } = repo([[], [row({ target: 8 })]]);
    const out = await r.patch("u1", "t1", { target: 8 });
    expect(merged(calls)?.target).toBe(8);
    expect(out?.target).toBe(8);
  });

  it("stores 0 as a goal of zero rather than treating it as a clear", async () => {
    const { r, calls } = repo([[], [row({ target: 0 })]]);
    const out = await r.patch("u1", "t1", { target: 0 });
    expect(merged(calls)?.target).toBe(0);
    expect(out?.target).toBe(0);
  });

  it("keeps the clear in the SAME statement as the rest of the save", async () => {
    // One MERGE, both changes: a second `SET target = NONE` statement would let
    // a rename that also cleared the goal half-land.
    const { r, calls } = repo([[], [row({ name: "Hydration" })]]);
    await r.patch("u1", "t1", { name: "Hydration", target: null });
    expect(calls.filter((c) => /UPDATE|SET |UNSET/.test(c.sql))).toHaveLength(
      1,
    );
    expect(merged(calls)).toMatchObject({ name: "Hydration", target: null });
  });
});

/**
 * The second clearable meta field, and the same three branches.
 *
 * A unit is not a caption: `sameUnit` matches a comparison member's series
 * against the group's, so a word left standing after the person emptied the box
 * changes who is measured how.
 */
describe("TrackerRepository.patch — the unit's three branches", () => {
  it("leaves the stored unit alone when it is not mentioned", async () => {
    const { r, calls } = repo([[], [row({ unit: "episodes" })]]);
    const out = await r.patch("u1", "t1", { name: "Shows" });
    expect(merged(calls)).not.toHaveProperty("unit");
    expect(out?.unit).toBe("episodes");
  });

  it("sends an explicit null when the unit is cleared", async () => {
    const { r, calls } = repo([[], [row()]]);
    await r.patch("u1", "t1", { unit: null });
    expect(merged(calls)).toHaveProperty("unit");
    expect(merged(calls)?.unit).toBeNull();
  });

  it("reads a nulled unit back as absent, not as null", async () => {
    const { r } = repo([[], [row({ unit: null })]]);
    const out = await r.patch("u1", "t1", { unit: null });
    expect(out).not.toBeNull();
    expect(out?.unit).toBeUndefined();
    expect(out?.name).toBe("Water");
  });

  it("replaces the unit with a new word", async () => {
    const { r, calls } = repo([[], [row({ unit: "glasses" })]]);
    const out = await r.patch("u1", "t1", { unit: "glasses" });
    expect(merged(calls)?.unit).toBe("glasses");
    expect(out?.unit).toBe("glasses");
  });
});

/**
 * The third clearable field, and the only one that does NOT clear through the
 * MERGE — which is the whole point of it having its own method.
 *
 * Being already a SET and already its own statement, it can erase the key
 * outright rather than store a stripped-on-read NULL, so a cleared tracker's
 * stored shape is identical to one that was never derived. `NONE` cannot ride in
 * a binding, so the branch is in the STATEMENT: both halves are asserted, that
 * the clear says NONE and binds no `$signal`, and that the row it produces reads
 * back and still parses.
 */

describe("TrackerRepository.setSignal — the ambient spec's three branches", () => {
  const SPEC = {
    system: "media",
    metric: "episodes",
    aggregate: "sum",
  } as const;

  /** Every statement that writes, in order. */
  const writes = (calls: Call[]) =>
    calls.filter((c) => /UPDATE|UNSET/.test(c.sql));

  it("leaves the stored spec alone when a save only patches meta", async () => {
    // A meta patch has no door to the spec at all: `TrackerMetaPatch` omits
    // `signal`, so a rename can never MERGE into a nested object it was not
    // asked about.
    const { r, calls } = repo([[], [row({ signal: SPEC, name: "Shows" })]]);
    const out = await r.patch("u1", "t1", { name: "Shows" });
    expect(merged(calls)).not.toHaveProperty("signal");
    expect(out?.signal).toEqual(SPEC);
  });

  it("erases the key with NONE when the spec is cleared, binding no value", async () => {
    const { r, calls } = repo([[], [row()]]);
    await r.setSignal("u1", "t1", null, "2026-08-11T00:00:00.000Z");
    const w = writes(calls);
    expect(w).toHaveLength(1);
    expect(w[0]?.sql).toContain("signal = NONE");
    // Not a stored NULL: a later `WHERE signal != NONE` would count one as a
    // live spec.
    expect(w[0]?.sql).not.toContain("$signal");
    expect(w[0]?.params).not.toHaveProperty("signal");
  });

  it("stamps updatedAt in the SAME statement as the clear", async () => {
    // A clear and its timestamp must not be able to half-land.
    const { r, calls } = repo([[], [row()]]);
    await r.setSignal("u1", "t1", null, "2026-08-11T00:00:00.000Z");
    const w = writes(calls)[0];
    expect(w?.sql).toContain("updatedAt = $now");
    expect(w?.params.now).toBe("2026-08-11T00:00:00.000Z");
  });

  it("reads a cleared tracker back as one with no spec, still a Tracker", async () => {
    // The second half. `get()` returns null if the row fails to parse, so a
    // clear producing an unparseable row surfaces as "the tracker vanished"
    // rather than "the tracker is self-logged now".
    const { r } = repo([[], [row({ source: "manual" })]]);
    const out = await r.setSignal("u1", "t1", null, "2026-08-11T00:00:00.000Z");
    expect(out).not.toBeNull();
    expect(out?.signal).toBeUndefined();
    expect(out?.name).toBe("Water");
  });

  it("survives a legacy row that already holds a NULL in the column", async () => {
    // A row can still hold a NULL from a hand edit, and `plain()` has to strip
    // that for the same reason it strips a nulled goal — or the tracker reads as
    // gone.
    const { r } = repo([[], [row({ signal: null })]]);
    const out = await r.setSignal("u1", "t1", null, "2026-08-11T00:00:00.000Z");
    expect(out).not.toBeNull();
    expect(out?.signal).toBeUndefined();
  });

  it("replaces the spec WHOLE, so a switched shape leaves nothing behind", async () => {
    const { r, calls } = repo([[], [row({ source: "derived", signal: SPEC })]]);
    const out = await r.setSignal("u1", "t1", SPEC, "2026-08-11T00:00:00.000Z");
    const w = writes(calls)[0];
    expect(w?.sql).toContain("signal = $signal");
    expect(w?.params.signal).toEqual(SPEC);
    // SET, never MERGE, or a group-shaped spec leaves a `groupId` sitting under
    // an inline-sources one.
    expect(w?.sql).not.toContain("MERGE");
    expect(out?.signal).toEqual(SPEC);
  });
});

/**
 * The tap, and why it cannot be a read-modify-write: `setData` replaces the
 * whole series, which is a LOST UPDATE for an increment, and the phone widget, a
 * browser tab and a chat bot can all log the same glass of water while their
 * owner is looking at none of them.
 *
 * **These fakes answer in the shape the SDK really answers in** — the
 * `{ success, result?, error? }` entry `.responses()` returns. A faked thrown
 * Error would be fiction: `db.query()` rejects with only the FIRST statement's
 * error, so a sentinel thrown inside a transaction arrives as the generic
 * "failed transaction" line and a branch matching it can never run.
 *
 * **Verified against the pinned engine (surrealdb/surrealdb:v3.1.3) with the
 * pinned SDK (2.0.3)**, where this statement was confirmed to: increment and
 * decrement one day; floor at zero and REMOVE the day key there; leave `notes`
 * and every sibling day untouched; answer `not-found` for a missing tracker AND
 * for another user's; answer `not-manual` for a `derived` one; and ACCEPT both
 * the legacy `self` source and a row with no `source` column. Twelve concurrent
 * +1 taps landed a count of 3 without a retry and 12 of 12 with one (32 of 32 at
 * 32-way).
 */
describe("TrackerRepository.logDelta — the atomic tap", () => {
  /** One statement's answer, in the shape `.responses()` really returns. */
  const ok = (result?: unknown) => ({ success: true, result });
  const err = (message: string) => ({ success: false, error: { message } });
  /** The engine's real wording when another writer committed first. */
  const CONFLICT = err(
    "Cannot COMMIT: Transaction conflict: Resource busy. This transaction can be retried",
  );
  /** What every OTHER statement of a failed transaction reports. */
  const GENERIC = err("The query was not executed due to a failed transaction");

  /** `script[i]` is the per-statement response list for the i-th query call. */
  function logRepo(...script: unknown[][]) {
    const calls: Call[] = [];
    let i = 0;
    const db = {
      query: (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        const responses = script[i++] ?? [];
        return { responses: async () => responses };
      },
    };
    return {
      r: new TrackerRepository({ getDb: () => db as never } as never),
      calls,
    };
  }

  const answered = (outcome: string, value = 7) => [
    ok(),
    ok({ outcome, date: "2026-08-11", value }),
    ok(),
  ];

  it("returns the day and value the engine computed, not a predicted one", async () => {
    const { r } = logRepo(answered("ok"));
    expect(await r.logDelta("u1", "t1", "2026-08-11", 5)).toEqual({
      date: "2026-08-11",
      value: 7,
    });
  });

  it("does the arithmetic in ONE transaction, never a read then a write", async () => {
    const { r, calls } = logRepo(answered("ok"));
    await r.logDelta("u1", "t1", "2026-08-11", 5);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    expect(calls[0]?.sql.trim().endsWith("COMMIT TRANSACTION;")).toBe(true);
    // The delta rides as a binding, applied to whatever the row holds. The
    // caller never sends a computed total, which is what makes two simultaneous
    // taps add up instead of overwrite.
    expect(calls[0]?.params.delta).toBe(5);
    expect(calls[0]?.sql).toContain("$counts[$date] ?? 0");
  });

  it("decides by RETURNING an outcome, never by throwing a sentinel", async () => {
    // A THROWn sentinel is invisible to the client, so a branch reading one is
    // dead code that reports every refusal as a generic failure.
    const { r, calls } = logRepo(answered("ok"));
    await r.logDelta("u1", "t1", "2026-08-11", 1);
    expect(calls[0]?.sql).not.toContain("THROW");
    expect(calls[0]?.sql).toContain("RETURN { outcome: $outcome");
  });

  it("writes ONE key of data.counts, leaving notes and other days alone", async () => {
    const { r, calls } = logRepo(answered("ok"));
    await r.logDelta("u1", "t1", "2026-08-11", 1);
    const sql = calls[0]?.sql ?? "";
    // `object::extend` folds in a one-key patch built by `from_entries` — the
    // dynamic KEY without a dynamic bracket assignment.
    expect(sql).toContain("object::from_entries([[$date, $next]])");
    expect(sql).toContain("object::extend($counts");
    // Not `SET data = …`: that would take `notes` with it.
    expect(sql).not.toMatch(/SET\s+data\s*=/);
    expect(sql).toContain("data.counts =");
  });

  it("floors at zero and REMOVES the day key there", async () => {
    const { r, calls } = logRepo(answered("ok", 0));
    const out = await r.logDelta("u1", "t1", "2026-08-11", -100);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("math::max([0,");
    // A stored 0 and an absent day mean different things to the heatmap, and an
    // over-undone day is the absent one.
    expect(sql).toContain("object::remove($counts, [$date])");
    expect(out).toEqual({ date: "2026-08-11", value: 0 });
  });

  it("scopes the read to the user, so an id alone reaches nothing", async () => {
    const { r, calls } = logRepo(answered("ok"));
    await r.logDelta("u1", "t1", "2026-08-11", 1);
    expect(calls[0]?.sql).toContain("user = $uid");
    expect(calls[0]?.params.uid).toBe("u1");
  });

  it("distinguishes a missing tracker from a non-manual one", async () => {
    // Both refusals come from the SAME read inside the transaction, so the API
    // can answer 404 vs 409 without a second query to tell them apart.
    const missing = logRepo(answered("not-found"));
    expect(await missing.r.logDelta("u1", "nope", "2026-08-11", 1)).toBe(
      "not-found",
    );
    const derived = logRepo(answered("not-manual"));
    expect(await derived.r.logDelta("u1", "t9", "2026-08-11", 1)).toBe(
      "not-manual",
    );
  });

  it("accepts the legacy `self` source and a row with none", async () => {
    // `TrackerSource` maps `self` forward on read and defaults an absent column
    // to manual, so a bare `source = 'manual'` gate refuses trackers that have
    // always been tappable.
    const { r, calls } = logRepo(answered("ok"));
    await r.logDelta("u1", "t1", "2026-08-11", 1);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("($t.source ?? 'manual')");
    expect(sql).toContain("$src != 'manual' AND $src != 'self'");
  });

  it("RETRIES the tap another writer beat to the row", async () => {
    // SurrealDB refuses the loser of a race rather than serialising it, so
    // without the retry most concurrent taps are dropped rather than merged. The
    // retryable wording lives on the COMMIT and is reachable ONLY through the
    // per-statement responses.
    const { r, calls } = logRepo(
      [ok(), GENERIC, CONFLICT],
      [ok(), GENERIC, CONFLICT],
      answered("ok"),
    );
    expect(await r.logDelta("u1", "t1", "2026-08-11", 1)).toEqual({
      date: "2026-08-11",
      value: 7,
    });
    expect(calls).toHaveLength(3);
  });

  it("gives up after a bounded number of conflicts", async () => {
    const { r, calls } = logRepo(
      ...Array.from({ length: 9 }, () => [ok(), CONFLICT]),
    );
    await expect(r.logDelta("u1", "t1", "2026-08-11", 1)).rejects.toThrow(
      /can be retried/,
    );
    // Bounded: a permanently hot row must not spin forever.
    expect(calls.length).toBeLessThanOrEqual(6);
  });

  it("reports the statement that actually broke, not the batch's first line", async () => {
    // Every sibling statement of a failed transaction carries the same useless
    // placeholder; the real reason is on the one that failed.
    const { r } = logRepo([ok(), GENERIC, err("Specific parse failure")]);
    await expect(r.logDelta("u1", "t1", "2026-08-11", 1)).rejects.toThrow(
      "Specific parse failure",
    );
  });

  it("throws rather than inventing a reading it cannot recognise", async () => {
    // The batch is past its COMMIT by the time anything is read, so the write
    // may well have landed and `{ value: 0 }` would put a number on screen for a
    // day that just changed.
    const { r } = logRepo([ok(), ok({ unexpected: true }), ok()]);
    await expect(r.logDelta("u1", "t1", "2026-08-11", 1)).rejects.toThrow(
      /unrecognized result/,
    );
  });
});
