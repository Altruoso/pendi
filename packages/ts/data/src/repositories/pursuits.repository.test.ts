import { describe, expect, it } from "vitest";
import { PursuitRepository } from "./pursuits.repository";

/**
 * The three pursuit fields the editor lets somebody EMPTY, and could not
 * actually remove.
 *
 * `patch` is a MERGE — an absent key leaves the stored value — so the editor's
 * "None" in the goal picker, and an emptied target-date box, both travelled as
 * a missing key and changed nothing. The picker said None and the pursuit was
 * still linked; the date box was empty and the finish line was still there.
 *
 * `null` is the one representable erase: MERGE stores it, `plain()` strips
 * NULLs on read, and the row parses as the "never set" it has always been.
 * Both halves are asserted, because each looks right alone.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/** A stored pursuit row as `SELECT *, meta::id(id) AS id` would return it. */
const row = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  title: "Finish Outer Wilds",
  kind: "finish-game",
  nature: ["personal"],
  progress: { unit: "hours", current: 4, total: 20 },
  status: "active",
  log: [],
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
    r: new PursuitRepository({ getDb: () => db as never } as never),
    calls,
  };
}

const merged = (calls: Call[]) =>
  calls.find((c) => c.sql.includes("MERGE"))?.params.__data as
    | Record<string, unknown>
    | undefined;

const CLEARABLE: [string, unknown][] = [
  ["targetDate", "2026-12-01"],
  ["linkedGoalLabel", "Guitar"],
  ["appeal", "dread"],
];

describe("PursuitRepository.patch — absent vs null vs a value", () => {
  it.each(
    CLEARABLE,
  )("leaves the stored %s alone when the key is absent", async (field, value) => {
    const { r, calls } = repo([
      [],
      [row({ [field]: value, title: "Renamed" })],
    ]);
    const out = await r.patch("u1", "p1", { title: "Renamed" });
    expect(merged(calls)).not.toHaveProperty(field);
    expect((out as unknown as Record<string, unknown>)?.[field]).toEqual(value);
  });

  it.each(
    CLEARABLE,
  )("sends an explicit null for %s when it is cleared", async (field) => {
    const { r, calls } = repo([[], [row()]]);
    await r.patch("u1", "p1", { [field]: null });
    expect(merged(calls)).toHaveProperty(field);
    expect(merged(calls)?.[field]).toBeNull();
  });

  it.each(
    CLEARABLE,
  )("writes a replacement %s through", async (field, value) => {
    const { r, calls } = repo([[], [row({ [field]: value })]]);
    await r.patch("u1", "p1", { [field]: value });
    expect(merged(calls)?.[field]).toEqual(value);
  });

  it("reads the nulled fields back as absent, not as null", async () => {
    // Without the strip, `Pursuit.parse` sees a null where it wants a string
    // and the row fails to parse — "unlink the goal" would read as "the
    // pursuit disappeared".
    const { r } = repo([
      [],
      [row({ targetDate: null, linkedGoalLabel: null, appeal: null })],
    ]);
    const out = await r.patch("u1", "p1", {
      targetDate: null,
      linkedGoalLabel: null,
      appeal: null,
    });
    expect(out).not.toBeNull();
    expect(out?.targetDate).toBeUndefined();
    expect(out?.linkedGoalLabel).toBeUndefined();
    expect(out?.appeal).toBeUndefined();
    expect(out?.title).toBe("Finish Outer Wilds");
  });
});
