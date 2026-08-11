import { describe, expect, it } from "vitest";
import { RhythmRepository } from "./rhythms.repository";

/**
 * A rhythm's cadence, its notes, and the date it was last done, all removable.
 *
 * `patch` is a MERGE, so an absent key leaves the stored value — which meant an
 * emptied cadence box could not put the gentle per-category default back, and
 * emptied notes stayed on the row. `null` is the erase: MERGE stores it,
 * `plain()` strips NULLs on read, and the row parses as the "never set" it has
 * always been.
 *
 * `lastDoneAt: null` deliberately does NOT touch the ambient counter. Un-logging
 * a date is a correction to this field; the counter is a record of what was
 * actually done on a day, and `patch` only captures for a `string`.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/** A stored rhythm row as `SELECT *, meta::id(id) AS id` would return it. */
const row = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  label: "Clean my desk",
  category: "chore",
  tags: ["indoor"],
  archived: false,
  createdAt: "2026-08-01T00:00:00.000Z",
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
    r: new RhythmRepository({ getDb: () => db as never } as never),
    calls,
  };
}

const merged = (calls: Call[]) =>
  calls.find((c) => c.sql.includes("MERGE"))?.params.__data as
    | Record<string, unknown>
    | undefined;

const CLEARABLE: [string, unknown][] = [
  ["lastDoneAt", "2026-08-01"],
  ["cadenceDays", 14],
  ["notes", "in the garage"],
];

describe("RhythmRepository.patch — absent vs null vs a value", () => {
  it.each(
    CLEARABLE,
  )("leaves the stored %s alone when the key is absent", async (field, value) => {
    const { r, calls } = repo([
      [],
      [row({ [field]: value, label: "Tidy the desk" })],
    ]);
    const out = await r.patch("u1", "r1", { label: "Tidy the desk" });
    expect(merged(calls)).not.toHaveProperty(field);
    expect((out as unknown as Record<string, unknown>)?.[field]).toEqual(value);
  });

  it.each(
    CLEARABLE,
  )("sends an explicit null for %s when it is cleared", async (field) => {
    const { r, calls } = repo([[], [row()]]);
    await r.patch("u1", "r1", { [field]: null });
    expect(merged(calls)).toHaveProperty(field);
    expect(merged(calls)?.[field]).toBeNull();
  });

  it("writes a replacement cadence and notes through", async () => {
    const { r, calls } = repo([[], [row({ cadenceDays: 14, notes: "x" })]]);
    await r.patch("u1", "r1", { cadenceDays: 14, notes: "x" });
    expect(merged(calls)?.cadenceDays).toBe(14);
    expect(merged(calls)?.notes).toBe("x");
  });

  it("reads the nulled fields back as absent, not as null", async () => {
    const { r } = repo([
      [],
      [row({ lastDoneAt: null, cadenceDays: null, notes: null })],
    ]);
    const out = await r.patch("u1", "r1", {
      lastDoneAt: null,
      cadenceDays: null,
      notes: null,
    });
    expect(out).not.toBeNull();
    expect(out?.lastDoneAt).toBeUndefined();
    expect(out?.cadenceDays).toBeUndefined();
    expect(out?.notes).toBeUndefined();
    expect(out?.label).toBe("Clean my desk");
  });

  it("does not bump the ambient counter when lastDoneAt is un-logged", async () => {
    // The counter is add-only and records what was DONE. Clearing this field is
    // a correction to the rhythm's own staleness date, and a correction that
    // wrote a day into the counter would be inventing an activity to record the
    // removal of one.
    const { r, calls } = repo([[], [row({ lastDoneAt: null })]]);
    await r.patch("u1", "r1", { lastDoneAt: null });
    expect(calls.some((c) => c.sql.includes("activity_counter"))).toBe(false);
  });

  it("still bumps the counter when lastDoneAt moves to a new day", async () => {
    // patch's capture path, unchanged: prior read, MERGE, re-read, UPSERT.
    const { r, calls } = repo([
      [row({ lastDoneAt: "2026-07-01" })],
      [],
      [row({ lastDoneAt: "2026-08-01" })],
      [],
    ]);
    await r.patch("u1", "r1", { lastDoneAt: "2026-08-01" });
    expect(calls.some((c) => c.sql.includes("activity_counter"))).toBe(true);
  });
});
