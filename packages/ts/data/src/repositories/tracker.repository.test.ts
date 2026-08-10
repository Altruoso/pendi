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
