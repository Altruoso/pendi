import { describe, expect, it } from "vitest";
import { TrackerRepository } from "./tracker.repository";

/**
 * A tracker's daily goal must be REMOVABLE, and the removal has to survive the
 * round trip.
 *
 * The failure this guards is invisible from either end alone. `patch` is a
 * MERGE, and MERGE cannot delete a key — so for as long as the patch type said
 * `target?: number`, an emptied goal field could only ever be spelled
 * `undefined`, which is the same thing as "not mentioned", and the old goal
 * outlived every attempt to clear it. That is not a cosmetic bug: a bound
 * tracker's goal is the denominator every comparison draws that member
 * against, so a number they had stopped choosing kept being shown to a group.
 *
 * The mechanism is the house one (`cohesion.repository.ts`), used verbatim for
 * the same field on the comparison side: MERGE stores a NULL, and `plain()`
 * strips NULLs on read, so a cleared goal comes back ABSENT and parses as the
 * "no goal" that has always been the absent case. Both halves are asserted
 * here, because each is correct-looking on its own and only the pair works.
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
    // The row already has a goal; this patch is a rename.
    const { r, calls } = repo([[], [row({ target: 12, name: "Hydration" })]]);
    const out = await r.patch("u1", "t1", { name: "Hydration" });
    // Nothing about `target` reaches the write, so MERGE cannot touch it.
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
    // The second half: SurrealDB now holds `target: NULL`, which is what a
    // subsequent SELECT returns. `plain()` must strip it, or `Tracker.parse`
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
    // A second `SET target = NONE` would erase the key outright, and was not
    // chosen: it splits one save into two writes, so a rename that also
    // cleared the goal could half-land. One MERGE, both changes.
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
 * A unit is not a caption. `sameUnit` matches a comparison member's series
 * against the group's, so a word left standing after the person emptied the box
 * — or after they switched the tracker onto an ambient signal that carries no
 * unit of its own — changes who is measured how, not just what a label reads.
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
 * A signal spec is a nested object, so it is written whole (`SET`) rather than
 * merged: a tracker re-pointed from a reusable group to inline sources must not
 * keep the old `groupId` standing beside the new sources. That verb is also what
 * lets a REMOVAL be spelled properly. `target` and `unit` clear by storing a
 * NULL that `plain()` strips on read, a route taken only because MERGE cannot
 * remove a key at all and a second `SET … = NONE` statement would have split one
 * save into two writes. Neither constraint applies here: `SET signal = NONE,
 * updatedAt = $now` is ONE statement that erases the key AND stamps the row, so
 * a cleared tracker's stored shape is identical to one that was never derived.
 *
 * `NONE` cannot ride in a binding — the JS SDK has no value for "no value" — so
 * the branch is in the STATEMENT. Both halves are asserted: that the clear says
 * NONE and binds no `$signal`, and that the row it produces reads back and still
 * parses.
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
    // The repository's version of "absent": a meta patch has no door to the
    // spec at all. `TrackerMetaPatch` omits `signal` precisely so a rename can
    // never MERGE into a nested object it was not asked about.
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
    // Not a stored NULL. A null bound into `$signal` would leave a value in the
    // row that only reads as absent because something remembers to strip it,
    // and that a later `WHERE signal != NONE` would count as a live spec.
    expect(w[0]?.sql).not.toContain("$signal");
    expect(w[0]?.params).not.toHaveProperty("signal");
  });

  it("stamps updatedAt in the SAME statement as the clear", async () => {
    // The reason the MERGE route was not copied here: a clear and its timestamp
    // must not be able to half-land.
    const { r, calls } = repo([[], [row()]]);
    await r.setSignal("u1", "t1", null, "2026-08-11T00:00:00.000Z");
    const w = writes(calls)[0];
    expect(w?.sql).toContain("updatedAt = $now");
    expect(w?.params.now).toBe("2026-08-11T00:00:00.000Z");
  });

  it("reads a cleared tracker back as one with no spec, still a Tracker", async () => {
    // The second half. `get()` returns null if the row fails to parse, so a
    // clear that produced an unparseable row would surface as "the tracker
    // vanished" rather than "the tracker is self-logged now".
    const { r } = repo([[], [row({ source: "manual" })]]);
    const out = await r.setSignal("u1", "t1", null, "2026-08-11T00:00:00.000Z");
    expect(out).not.toBeNull();
    expect(out?.signal).toBeUndefined();
    expect(out?.name).toBe("Water");
  });

  it("survives a legacy row that already holds a NULL in the column", async () => {
    // Belt to the braces: NONE is what this method writes now, but a row could
    // hold a NULL from a hand edit, and `plain()` has to strip that for the same
    // reason it strips a nulled goal — or the tracker reads as gone.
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
    // SET, never MERGE — the assertion that a group-shaped spec cannot leave a
    // `groupId` sitting under an inline-sources one.
    expect(w?.sql).not.toContain("MERGE");
    expect(out?.signal).toEqual(SPEC);
  });
});

/**
 * The tap, and why it cannot be a read-modify-write.
 *
 * `setData` replaces the whole series, which is right for an edit (a removed
 * day must really disappear) and a LOST UPDATE for an increment: two taps read
 * `3`, both write `4`, and one of them is gone. That is not theoretical — the
 * phone widget, a browser tab and a chat bot can all log the same glass of
 * water while their owner is looking at none of them.
 *
 * `logDelta` therefore does the arithmetic where the data is, in one
 * transaction. These tests pin the parts that are decidable from the SQL: what
 * the statement does, which refusals are distinguished, and that the answer
 * comes from the engine rather than from a guess.
 *
 * **The SurrealQL itself was verified against the pinned engine
 * (surrealdb/surrealdb:v3.1.3), not just asserted here.** Run against a real
 * database, this statement was confirmed to: increment and decrement one day;
 * floor at zero and REMOVE the day key at zero; leave `notes` and every sibling
 * day untouched; refuse another user's tracker as not-found; refuse a `derived`
 * tracker as not-manual; and ACCEPT both the legacy `self` source and a row
 * with no `source` column at all. That last pair is the reason the predicate is
 * not the obvious `source = 'manual'`: `TrackerSource` maps `self` forward on
 * read, so the obvious version silently refuses every tracker made before that
 * rename. A transaction's results were also confirmed to arrive one per
 * statement with BEGIN first, which is the offset the index arithmetic uses.
 */
describe("TrackerRepository.logDelta — the atomic tap", () => {
  /** SurrealDB answers a transaction with one result per statement, BEGIN
   *  included and answering first, so the closing RETURN lands at index
   *  `statementCount`. */
  const engineAnswer = (index: number, payload: unknown) => {
    const res: unknown[] = Array(index + 2).fill(null);
    res[index] = payload;
    return res;
  };

  function logRepo(answer: unknown) {
    const calls: Call[] = [];
    const db = {
      query: async (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
    return {
      r: new TrackerRepository({ getDb: () => db as never } as never),
      calls,
    };
  }

  const OK = engineAnswer(9, { date: "2026-08-11", value: 7 });

  it("returns the day and value the engine computed, not a predicted one", async () => {
    const { r } = logRepo(OK);
    const out = await r.logDelta("u1", "t1", "2026-08-11", 5);
    expect(out).toEqual({ date: "2026-08-11", value: 7 });
  });

  it("does the arithmetic in ONE transaction, never a read then a write", async () => {
    const { r, calls } = logRepo(OK);
    await r.logDelta("u1", "t1", "2026-08-11", 5);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    expect(calls[0]?.sql.trim().endsWith("COMMIT TRANSACTION;")).toBe(true);
    // The delta rides as a binding and is applied to whatever the row holds —
    // the caller never sends a computed total, which is what makes two
    // simultaneous taps add up instead of overwrite.
    expect(calls[0]?.params.delta).toBe(5);
    expect(calls[0]?.sql).toContain("$counts[$date] ?? 0");
  });

  it("writes ONE key of data.counts, leaving notes and other days alone", async () => {
    const { r, calls } = logRepo(OK);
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
    const { r, calls } = logRepo(
      engineAnswer(9, { date: "2026-08-11", value: 0 }),
    );
    const out = await r.logDelta("u1", "t1", "2026-08-11", -100);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("math::max([0,");
    // A stored 0 and an absent day mean different things to the heatmap; an
    // over-undone day is the absent one.
    expect(sql).toContain("object::remove($counts, [$date])");
    expect(out).toEqual({ date: "2026-08-11", value: 0 });
  });

  it("scopes the read to the user, so an id alone reaches nothing", async () => {
    const { r, calls } = logRepo(OK);
    await r.logDelta("u1", "t1", "2026-08-11", 1);
    expect(calls[0]?.sql).toContain("user = $uid");
    expect(calls[0]?.params.uid).toBe("u1");
  });

  it("distinguishes a missing tracker from a non-manual one", async () => {
    // Both refusals come from the SAME read inside the transaction, so the API
    // can answer 404 vs 409 without a second query to tell them apart.
    const missing = logRepo(new Error("An error occurred: tracker_not_found"));
    expect(await missing.r.logDelta("u1", "nope", "2026-08-11", 1)).toBe(
      "not-found",
    );
    const derived = logRepo(new Error("An error occurred: tracker_not_manual"));
    expect(await derived.r.logDelta("u1", "t9", "2026-08-11", 1)).toBe(
      "not-manual",
    );
  });

  it("accepts the legacy `self` source and a row with none", async () => {
    // The trap a bare `source = 'manual'` predicate falls into: `TrackerSource`
    // maps `self` forward on read and defaults an absent column to manual, so
    // the obvious gate refuses trackers that have always been tappable.
    const { r, calls } = logRepo(OK);
    await r.logDelta("u1", "t1", "2026-08-11", 1);
    const sql = calls[0]?.sql ?? "";
    expect(sql).toContain("($t.source ?? 'manual')");
    expect(sql).toContain("$src != 'manual' AND $src != 'self'");
  });

  it("lets a real database failure through instead of calling it a refusal", async () => {
    const { r } = logRepo(new Error("Connection refused"));
    await expect(r.logDelta("u1", "t1", "2026-08-11", 1)).rejects.toThrow(
      "Connection refused",
    );
  });
});
