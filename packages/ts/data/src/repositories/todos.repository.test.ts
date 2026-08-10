import { describe, expect, it } from "vitest";
import { TodoRepository } from "./todos.repository";

/**
 * A to-do's optional fields must be REMOVABLE, and the removal has to survive
 * the round trip.
 *
 * `patch` is a MERGE, and MERGE cannot delete a key — so for as long as the
 * patch type said `deadline?: string`, an emptied box could only ever be
 * spelled `undefined`, which is the same thing as "not mentioned", and the old
 * value outlived every attempt to clear it. The plate's hobby menu had a
 * literal **"Unlink"** item that did nothing for exactly this reason: it sent
 * `{ goalLabel: undefined }`, the key never left the browser, and the to-do
 * stayed linked.
 *
 * The mechanism is the house one (`cohesion.repository.ts`): MERGE STORES a
 * null, and `plain()` STRIPS nulls on read, so a cleared field comes back
 * absent and parses as the "never set" it has always looked like. Both halves
 * are asserted here, because each is correct-looking on its own and only the
 * pair works.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/** A stored to-do row as `SELECT *, meta::id(id) AS id` would return it. */
const row = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  title: "Register for the exam",
  status: "open",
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
    r: new TodoRepository({ getDb: () => db as never } as never),
    calls,
  };
}

const merged = (calls: Call[]) =>
  calls.find((c) => c.sql.includes("MERGE"))?.params.__data as
    | Record<string, unknown>
    | undefined;

/** Every field `UpdateTodoRequest` makes nullable, and a value for each. */
const CLEARABLE: [string, unknown][] = [
  ["deadline", "2026-08-12"],
  ["notBefore", "2026-08-12T09:00:00.000Z"],
  ["remindAt", "2026-08-12T09:00:00.000Z"],
  ["notes", "the long version"],
  ["estimatedMin", 30],
  ["goalLabel", "Guitar"],
  ["firstStep", "open the doc"],
  ["ifThen", "when I finish lunch, I will open the file"],
  ["appeal", "love"],
];

describe("TodoRepository.patch — absent vs null vs a value", () => {
  it.each(
    CLEARABLE,
  )("leaves the stored %s alone when the key is absent", async (field, value) => {
    // The row already has the field; this patch is a rename.
    const { r, calls } = repo([
      [],
      [row({ [field]: value, title: "Renamed" })],
    ]);
    const out = await r.patch("u1", "t1", { title: "Renamed" });
    // Nothing about the field reaches the write, so MERGE cannot touch it.
    expect(merged(calls)).not.toHaveProperty(field);
    expect((out as unknown as Record<string, unknown>)?.[field]).toEqual(value);
  });

  it.each(
    CLEARABLE,
  )("sends an explicit null for %s when it is cleared", async (field) => {
    const { r, calls } = repo([[], [row()]]);
    await r.patch("u1", "t1", { [field]: null });
    // Present AND null — the two things a dropped key cannot say.
    expect(merged(calls)).toHaveProperty(field);
    expect(merged(calls)?.[field]).toBeNull();
  });

  it.each(
    CLEARABLE,
  )("writes a replacement %s through", async (field, value) => {
    const { r, calls } = repo([[], [row({ [field]: value })]]);
    await r.patch("u1", "t1", { [field]: value });
    expect(merged(calls)?.[field]).toEqual(value);
  });

  it("reads a nulled field back as absent, not as null", async () => {
    // The second half: SurrealDB now holds `deadline: NULL`, which is what a
    // subsequent SELECT returns. `plain()` must strip it, or `Todo.parse` sees
    // a null where it wants a string and the whole row fails to parse —
    // turning "clear the deadline" into "the to-do disappeared".
    const { r } = repo([
      [],
      [row({ deadline: null, goalLabel: null, appeal: null })],
    ]);
    const out = await r.patch("u1", "t1", {
      deadline: null,
      goalLabel: null,
      appeal: null,
    });
    expect(out).not.toBeNull();
    expect(out?.deadline).toBeUndefined();
    expect(out?.goalLabel).toBeUndefined();
    expect(out?.appeal).toBeUndefined();
    expect(out?.title).toBe("Register for the exam");
  });
});

/**
 * The linked reminder's lifecycle is the one clear with a second consequence:
 * a cue for a time nobody chose any more has nothing left to fire about. This
 * lives in the repository rather than the controller because the chat tools
 * write straight through here — see {@link TodoRepository}'s own note.
 */
describe("TodoRepository.patch — clearing remindAt drops the cue", () => {
  function withReminders(results: unknown[][] = []) {
    const removed: { kind: string; id: string }[] = [];
    const created: unknown[] = [];
    let i = 0;
    const db = {
      query: async () => [results[i++] ?? []],
    };
    const reminders = {
      listByUser: async () => [],
      createFor: async (_u: string, rem: unknown) => {
        created.push(rem);
        return rem as never;
      },
      removeByEntity: async (_u: string, kind: string, id: string) => {
        removed.push({ kind, id });
      },
    };
    return {
      r: new TodoRepository(
        { getDb: () => db as never } as never,
        reminders as never,
      ),
      removed,
      created,
    };
  }

  it("removes the linked reminder on remindAt: null", async () => {
    const { r, removed } = withReminders([[], [row()]]);
    await r.patch("u1", "t1", { remindAt: null });
    expect(removed).toEqual([{ kind: "todo", id: "t1" }]);
  });

  it("leaves the cue standing when remindAt is merely absent", async () => {
    const { r, removed, created } = withReminders([
      [],
      [row({ remindAt: "2026-08-12T09:00:00.000Z" })],
    ]);
    await r.patch("u1", "t1", { deadline: null });
    expect(removed).toEqual([]);
    expect(created).toEqual([]);
  });
});
