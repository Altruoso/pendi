import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/**
 * When a to-do was finished is written HERE, by the transition, not by whoever
 * happened to ask.
 *
 * The HTTP controller used to stamp `completedAt` itself, and the chat tool
 * `update_todo` and the on-device `updateTodo` both write straight through this
 * repository — so "Pendi, I did that one" completed a to-do with no completion
 * time at all, and the same act through two doors produced two different rows.
 * An unstamped done to-do then sorts last in "Done lately" (the API's own sort
 * and the plate both read `completedAt ?? ''`), so the thing you just finished
 * is the one that disappears.
 *
 * The instant itself is asserted through a frozen clock rather than a
 * tolerance: the whole claim is that two doors produce the SAME row, and that
 * is only checkable if "now" is one value.
 */
describe("TodoRepository.patch — the completion stamp", () => {
  const NOW = "2026-08-09T12:00:00.000Z";

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The write that owns `completedAt`, whichever way it went. */
  const stamping = (calls: Call[]) =>
    calls.find((c) => c.sql.includes("completedAt"));

  it("stamps the instant when a to-do is checked off", async () => {
    const { r, calls } = repo([[], [row({ status: "done" })]]);
    await r.patch("u1", "t1", { status: "done" });
    const w = stamping(calls);
    expect(w?.sql).toContain("SET completedAt = (completedAt ?? $now)");
    expect(w?.params.now).toBe(NOW);
    expect(w?.params.tid).toBe("t1");
    expect(w?.params.uid).toBe("u1");
  });

  it("keeps the FIRST instant when an already-done to-do is written done again", async () => {
    // Set-once, the guard `CalendarFeedRepository.getOrCreate` uses on
    // `createdAt`: a retry, an offline replay or a second Confirm on the same
    // chat card must not walk the item back to the top of "Done lately" for
    // something that already happened. `??` is the whole assertion — a bare
    // `completedAt = $now` would move it every time.
    const { r, calls } = repo([[], [row({ status: "done" })]]);
    await r.patch("u1", "t1", { status: "done" });
    expect(stamping(calls)?.sql).toContain("(completedAt ?? $now)");
    expect(stamping(calls)?.sql).not.toContain("completedAt = $now\n");
  });

  it("clears the stamp when a to-do is re-opened", async () => {
    // A MERGE cannot remove a field — `completedAt: undefined` never leaves the
    // caller — which is why re-opening used to leave a stale completion time
    // sitting on an OPEN to-do. Explicit UNSET, as `clearCompletion` does it.
    const { r, calls } = repo([[], [row()]]);
    await r.patch("u1", "t1", { status: "open" });
    expect(stamping(calls)?.sql).toContain("SET completedAt = NONE");
    expect(stamping(calls)?.params.now).toBeUndefined();
  });

  it("says nothing about completion on an edit that says nothing about status", async () => {
    // A retitle is not a statement about when the work finished.
    const { r, calls } = repo([[], [row({ title: "Renamed" })]]);
    await r.patch("u1", "t1", { title: "Renamed" });
    expect(stamping(calls)).toBeUndefined();
  });

  it("stamps BEFORE the read, so the row it returns is the row it wrote", async () => {
    // Ordering is the difference between a caller seeing the stamp now and
    // seeing it on the next fetch — and the chat card echoes what it got back.
    const { r, calls } = repo([[], [row({ status: "done" })]]);
    await r.patch("u1", "t1", { status: "done" });
    const stamp = calls.findIndex((c) => c.sql.includes("completedAt"));
    const read = calls.findIndex((c) => c.sql.startsWith("SELECT"));
    expect(stamp).toBeGreaterThanOrEqual(0);
    expect(read).toBeGreaterThan(stamp);
  });

  it("refuses a completedAt handed in by a caller", async () => {
    // `TodoPatch` omits the field so no typed caller can send one, but the
    // on-device door casts its body through `as never`. One author for this
    // field, and it is the transition above — not the request body.
    const { r, calls } = repo([[], [row({ status: "done" })]]);
    await r.patch("u1", "t1", {
      status: "done",
      completedAt: "1999-01-01T00:00:00.000Z",
    } as never);
    expect(merged(calls)).not.toHaveProperty("completedAt");
    expect(merged(calls)).toMatchObject({ status: "done" });
    expect(stamping(calls)?.params.now).toBe(NOW);
  });

  it("writes the status and its stamp as ONE transaction, not two round trips", async () => {
    // The status and the instant are a single fact about the row. Split across
    // two queries, SurrealDB commits them separately — a failure in between
    // leaves an OPEN to-do carrying a completion time, and set-once can never
    // heal THAT: `??` fills a missing value, it does not correct a wrong one.
    const { r, calls } = repo([[], [row({ status: "done" })]]);
    await r.patch("u1", "t1", { status: "done" });
    const writes = calls.filter((c) => c.sql.includes("UPDATE todo"));
    expect(writes).toHaveLength(1);
    expect(writes[0].sql.startsWith("BEGIN TRANSACTION;")).toBe(true);
    expect(writes[0].sql.trim().endsWith("COMMIT TRANSACTION;")).toBe(true);
    expect(writes[0].sql).toContain("MERGE $__data");
    expect(writes[0].sql).toContain("completedAt = (completedAt ?? $now)");
  });

  it("opens no transaction for a write that has only one statement", async () => {
    // A transaction earns its keep by making two statements one; wrapping a
    // lone MERGE would just be ceremony on the commonest write in the app.
    const { r, calls } = repo([[], [row({ title: "Renamed" })]]);
    await r.patch("u1", "t1", { title: "Renamed" });
    const writes = calls.filter((c) => c.sql.includes("UPDATE todo"));
    expect(writes).toHaveLength(1);
    expect(writes[0].sql).not.toContain("TRANSACTION");
  });
});

/**
 * The create door, held to the same rule.
 *
 * Nothing in the product creates a finished to-do today — all three doors
 * hard-code `status: 'open'` — but the type admits one, and "the stamp is
 * derived from the status" is either true at every door or it is a convention
 * someone will eventually miss.
 */
describe("TodoRepository.createFor — the same derivation at the other door", () => {
  const NOW = "2026-08-09T12:00:00.000Z";

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const created = (calls: Call[]) =>
    calls.find((c) => c.sql.includes("CREATE"))?.params.__data as
      | Record<string, unknown>
      | undefined;

  const draft = (over: Record<string, unknown> = {}) =>
    ({
      title: "Register for the exam",
      status: "open",
      createdAt: "2026-08-01T00:00:00.000Z",
      ...over,
    }) as never;

  it("leaves an open to-do unstamped", async () => {
    const { r, calls } = repo([[row()]]);
    await r.createFor("u1", draft());
    expect(created(calls)).not.toHaveProperty("completedAt");
  });

  it("stamps a to-do that is born finished", async () => {
    const { r, calls } = repo([[row({ status: "done", completedAt: NOW })]]);
    await r.createFor("u1", draft({ status: "done" }));
    expect(created(calls)?.completedAt).toBe(NOW);
  });

  it("ignores a completedAt handed to the create door", async () => {
    const { r, calls } = repo([[row()]]);
    await r.createFor(
      "u1",
      draft({ completedAt: "1999-01-01T00:00:00.000Z" }),
    );
    // Open, so no stamp — and certainly not the one the caller invented.
    expect(created(calls)).not.toHaveProperty("completedAt");
  });
});
