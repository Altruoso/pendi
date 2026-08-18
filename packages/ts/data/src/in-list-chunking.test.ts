import type { Surreal } from "surrealdb";
import { describe, expect, it } from "vitest";
import type { DbHandle } from "./db-handle";
import { chunkIds, MAX_IN_LIST } from "./internal/query";
import { AvailabilityMarksRepository } from "./repositories/availability-marks.repository";
import { DeletedUserRepository } from "./repositories/deleted-user.repository";
import {
  ReleaseNoticeRepository,
  TrackedMediaRepository,
} from "./repositories/media.repository";
import { DeviceTokenRepository } from "./repositories/notifications.repository";
import { StoryRepository } from "./repositories/stories.repository";

/**
 * The `IN`-list cliff, as a property of every batched read rather than a note
 * on one of them.
 *
 * On the pinned engine (surrealdb/surrealdb:v3.1.3) a `WHERE <col> IN …` list
 * of 32 ids or fewer plans as a `UnionIndexScan` — one seek per id — and 33
 * flips the whole statement to a full `TableScan`. Sampling the list length
 * from 1 to 256 against a 4000-row table shows exactly those two shapes and
 * nothing in between. The audiences that reach the limit are precisely the ones
 * that pass it: a circle with no membership cap, a whole friends list, a cron
 * page of several thousand.
 *
 * **But the cliff only exists where the id column's index was driving the plan,
 * and that is not every read with a long `IN` list.** Where the statement's
 * other predicates bind a different index — `story_active`,
 * `release_notice_status` — the id list is a filter the planner applies on top,
 * there is nothing to fall off, and splitting merely repeats the same seek once
 * per chunk. Those two are pinned as single-statement below, with the
 * measurements, because chunking them is a 2.5x REGRESSION that looks like a fix.
 *
 * For the reads that do split, what is asserted here is not "the code calls a
 * helper" — it is the two things that make a split correct:
 *
 *  1. **No statement ever carries more than 32 ids**, and the union of the
 *     chunks is exactly the deduplicated input. A split that drops or
 *     duplicates an id is worse than the scan it replaced.
 *  2. **Merging the chunk answers reproduces the single-statement answer**,
 *     including the orderings callers depend on. This is the half a chunking
 *     change breaks silently: each chunk applies its own `ORDER BY`, so a total
 *     ordering has to be restored in TS, while a per-user "last row wins" is
 *     safe only because a user's rows never span two chunks.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

/** The id list a statement bound, whichever parameter name it used. */
function boundIds(call: Call): string[] {
  const m = /IN \$(\w+)/.exec(call.sql);
  if (!m) throw new Error(`no IN list in: ${call.sql}`);
  return call.params[m[1] as string] as string[];
}

/**
 * A fake that answers each statement from `rows`, applying only the predicates
 * the SQL actually carries. The `IN` filter is read out of the emitted SQL, so
 * a repository that stopped binding a chunk would return everything here rather
 * than quietly passing.
 */
function store(rows: Record<string, unknown>[]) {
  const calls: Call[] = [];
  const db = {
    query: (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      let out = rows;
      const inMatch = /(\w+) IN \$(\w+)/.exec(sql);
      if (inMatch) {
        const col = inMatch[1] as string;
        const ids = params[inMatch[2] as string] as string[];
        out = out.filter((r) => ids.includes(r[col] as string));
      }
      if (sql.includes("status = 'sent'")) {
        out = out.filter((r) => r.status === "sent");
      }
      if (sql.includes("status = 'completed'")) {
        out = out.filter((r) => r.status === "completed");
      }
      if (sql.includes("timezone != NONE")) {
        out = out.filter((r) => r.timezone != null);
      }
      if (sql.includes("openToCompany = true")) {
        out = out.filter((r) => r.openToCompany === true);
      }
      if (sql.includes("expiresAt > $now")) {
        out = out.filter(
          (r) => (r.expiresAt as string) > (params.now as string),
        );
      }
      if (sql.includes("date >= $from")) {
        out = out.filter(
          (r) =>
            (r.date as string) >= (params.from as string) &&
            (r.date as string) <= (params.to as string),
        );
      }
      // Each chunk applies its own ORDER BY, exactly as the engine would.
      const order = /ORDER BY (\w+) ASC/.exec(sql);
      if (order) {
        const key = order[1] as string;
        out = [...out].sort((a, b) =>
          String(a[key] ?? "").localeCompare(String(b[key] ?? "")),
        );
      }
      const projected = sql.startsWith("SELECT VALUE user")
        ? out.map((r) => r.user)
        : out;
      return Promise.resolve([projected]);
    },
  };
  const handle: DbHandle = { getDb: () => db as unknown as Surreal };
  return { calls, handle };
}

/** 80 ids — comfortably past the cliff, and not a multiple of 32. */
const MANY = Array.from(
  { length: 80 },
  (_, i) => `u${String(i).padStart(3, "0")}`,
);

/**
 * The engine's limit, written as a LITERAL rather than as `MAX_IN_LIST`.
 *
 * The constant is a claim about SurrealDB 3.1.3, so a test that measured
 * against it would agree with any value the constant happened to hold — raise
 * it to 33 and every chunk assertion below would still pass while every
 * statement had gone back to scanning. This is the number the engine was
 * observed to change plan at, and it is the number the tests hold the code to.
 */
const MEASURED_LIMIT = 32;

/** Every id-carrying statement respected the cap and covered the input exactly. */
function expectWellFormedChunking(calls: Call[], input: string[]) {
  const lists = calls.map(boundIds);
  expect(lists.length).toBe(Math.ceil(new Set(input).size / MEASURED_LIMIT));
  for (const list of lists) {
    expect(list.length).toBeLessThanOrEqual(MEASURED_LIMIT);
    expect(list.length).toBeGreaterThan(0);
  }
  const seen = lists.flat();
  // Exactly once each: a chunker that overlapped would double-count every row
  // in the overlap, which several of these readers append rather than assign.
  expect(seen.length).toBe(new Set(seen).size);
  expect([...seen].sort()).toEqual([...new Set(input)].sort());
}

describe("chunkIds", () => {
  it("splits at the length the engine was measured to change plan at", () => {
    // Pinned to the observation, not to the constant: 32 ids plan as a union of
    // per-id seeks and 33 plan as a full table scan, so 32 is the largest list
    // worth sending. If a future engine moves the cliff, this is the assertion
    // that should be re-measured and re-written — not quietly widened.
    expect(MAX_IN_LIST).toBe(MEASURED_LIMIT);
    expect(chunkIds(Array.from({ length: 32 }, (_, i) => `u${i}`)).length).toBe(
      1,
    );
    expect(chunkIds(Array.from({ length: 33 }, (_, i) => `u${i}`)).length).toBe(
      2,
    );
  });

  it("never exceeds the cap and loses nothing", () => {
    for (const n of [0, 1, 31, 32, 33, 64, 65, 200]) {
      const ids = Array.from({ length: n }, (_, i) => `u${i}`);
      const chunks = chunkIds(ids);
      expect(chunks.every((c) => c.length <= MEASURED_LIMIT)).toBe(true);
      expect(chunks.flat()).toEqual(ids);
      expect(chunks.length).toBe(Math.ceil(n / MEASURED_LIMIT));
    }
  });

  it("deduplicates BEFORE chunking, so no id lands in two chunks", () => {
    // 40 distinct ids, each repeated — one long list would have run 80 through
    // the splitter and put the same person in two answers.
    const ids = Array.from({ length: 40 }, (_, i) => `u${i}`);
    const chunks = chunkIds([...ids, ...ids]);
    expect(chunks.flat()).toEqual(ids);
    expect(chunks.length).toBe(2);
  });

  it("is empty for an empty list, so callers issue no query at all", () => {
    expect(chunkIds([])).toEqual([]);
  });
});

describe("every batched user read splits its IN list", () => {
  it("availability marks — a circle has no membership cap", async () => {
    const rows = MANY.map((u) => ({
      id: `m-${u}`,
      user: u,
      date: "2026-08-02",
      start: "09:00",
      end: "10:00",
    }));
    const { calls, handle } = store([
      ...rows,
      {
        id: "far",
        user: MANY[0],
        date: "2026-12-01",
        start: "09:00",
        end: "10:00",
      },
    ]);
    const marks = await new AvailabilityMarksRepository(handle).listByUsers(
      MANY,
      "2026-08-01",
      "2026-08-03",
    );
    expectWellFormedChunking(calls, MANY);
    // Every asked-for user came back, and the date filter still applied.
    expect(marks.length).toBe(MANY.length);
    expect(new Set(marks.map((m) => m.user))).toEqual(new Set(MANY));
  });

  it("device tokens — the broadcast fan-out", async () => {
    const { calls, handle } = store(
      MANY.map((u) => ({
        id: `t-${u}`,
        user: u,
        token: `tok-${u}`,
        platform: "ios",
      })),
    );
    const tokens = await new DeviceTokenRepository(handle).listForUsers(MANY);
    expectWellFormedChunking(calls, MANY);
    expect(tokens.map((t) => t.user).sort()).toEqual([...MANY].sort());
  });

  it("deleted-user tombstones — the whole friends list at once", async () => {
    const deleted = MANY.filter((_, i) => i % 3 === 0);
    const { calls, handle } = store(deleted.map((u) => ({ user: u })));
    const found = await new DeletedUserRepository(handle).filterDeleted(MANY);
    expectWellFormedChunking(calls, MANY);
    expect([...found].sort()).toEqual([...deleted].sort());
  });

  it("open companions — one id per accepted friend", async () => {
    const viewer = "viewer";
    const open = MANY.slice(0, 50);
    const { calls, handle } = store([
      { user: viewer, provider: "tmdb", externalId: "42", openToCompany: true },
      ...open.map((u) => ({
        user: u,
        provider: "tmdb",
        externalId: "42",
        openToCompany: true,
      })),
      // Tracks it but has not opened up — must never be reported.
      {
        user: MANY[60],
        provider: "tmdb",
        externalId: "42",
        openToCompany: false,
      },
    ]);
    const companions = await new TrackedMediaRepository(handle).openCompanions(
      "tmdb",
      "42",
      viewer,
      MANY,
    );
    expectWellFormedChunking(calls, [viewer, ...MANY]);
    expect(companions.sort()).toEqual([...open].sort());
    expect(companions).not.toContain(MANY[60]);
    expect(companions).not.toContain(viewer);
  });
});

/**
 * The two reads that look like every other batched user read and must NOT be
 * split.
 *
 * Both are served by an index the STATEMENT's literal predicates bind —
 * `story_active` (status, expiresAt) and `release_notice_status` — with the id
 * list applied only as a filter on top. The id column's index was never driving
 * the plan, so there is no cliff to avoid, and splitting repeats the same seek
 * once per chunk. Measured on the pinned 3.1.3 at an audience of 80: stories
 * 27.9 ms as one statement against 70.7 ms as three, notices 102 ms against
 * 232 ms.
 *
 * They are pinned here because "this one takes an unbounded user list, chunk it
 * like the rest" is exactly the reasonable-looking change that would make them
 * two and a half times slower, and nothing else in the suite would notice.
 */
describe("the reads that must stay unchunked", () => {
  it("stories issue ONE statement, however long the audience", async () => {
    const { calls, handle } = store(
      MANY.map((u) => ({
        id: `s-${u}`,
        user: u,
        status: "completed",
        expiresAt: "2099-01-01T00:00:00.000Z",
        publishedAt: "2026-08-01T00:00:00.000Z",
      })),
    );
    const stories = await new StoryRepository(handle).listActiveByAuthors(
      MANY,
      "2026-08-01T00:00:00.000Z",
    );
    expect(calls.length).toBe(1);
    expect(boundIds(calls[0] as Call)).toEqual(MANY);
    expect(stories.length).toBe(MANY.length);
  });

  it("last-sent instants issue ONE statement, however long the batch", async () => {
    const { calls, handle } = store(
      MANY.map((u) => ({
        user: u,
        status: "sent",
        sentAt: "2026-08-01T00:00:00.000Z",
      })),
    );
    const last = await new ReleaseNoticeRepository(handle).lastSentAtForUsers(
      MANY,
    );
    expect(calls.length).toBe(1);
    expect(boundIds(calls[0] as Call)).toEqual(MANY);
    expect(last.size).toBe(MANY.length);
  });
});

describe("merging chunk answers preserves what callers depend on", () => {
  it("timezones still take each user's NEWEST device", async () => {
    // Two devices per user, the newer one written first so the answer depends
    // on the ORDER BY rather than on insertion order.
    const { calls, handle } = store(
      MANY.flatMap((u) => [
        {
          user: u,
          timezone: `new/${u}`,
          lastSeenAt: "2026-08-02T00:00:00.000Z",
        },
        {
          user: u,
          timezone: `old/${u}`,
          lastSeenAt: "2026-08-01T00:00:00.000Z",
        },
        { user: u, timezone: null, lastSeenAt: "2026-08-03T00:00:00.000Z" },
      ]),
    );
    const zones = await new DeviceTokenRepository(handle).timezonesForUsers(
      MANY,
    );
    expectWellFormedChunking(calls, MANY);
    expect(zones.size).toBe(MANY.length);
    for (const u of MANY) expect(zones.get(u)).toBe(`new/${u}`);
  });

  it("last-sent instants take each user's NEWEST notice (unchunked)", async () => {
    // Kept beside the chunked readers because it shares their merge shape —
    // ordered rows, last one per user wins — even though it issues one
    // statement. A future decision to chunk it must keep this true.
    const { calls, handle } = store(
      MANY.flatMap((u) => [
        { user: u, status: "sent", sentAt: "2026-08-02T00:00:00.000Z" },
        { user: u, status: "sent", sentAt: "2026-08-01T00:00:00.000Z" },
        { user: u, status: "pending", sentAt: "2026-08-09T00:00:00.000Z" },
      ]),
    );
    const last = await new ReleaseNoticeRepository(handle).lastSentAtForUsers(
      MANY,
    );
    expect(calls.length).toBe(1);
    expect(last.size).toBe(MANY.length);
    for (const u of MANY) expect(last.get(u)).toBe("2026-08-02T00:00:00.000Z");
  });

  it("a repeated id is asked about once, not twice", async () => {
    // The readers that build a Map or a Set would not notice, but the ones that
    // append would return the same row twice.
    const { calls, handle } = store(
      MANY.map((u) => ({
        id: `t-${u}`,
        user: u,
        token: `tok-${u}`,
        platform: "ios",
      })),
    );
    const tokens = await new DeviceTokenRepository(handle).listForUsers([
      ...MANY,
      ...MANY,
    ]);
    expectWellFormedChunking(calls, MANY);
    expect(tokens.length).toBe(MANY.length);
  });

  it("an empty audience issues no query at all", async () => {
    const { calls, handle } = store([]);
    const repo = new DeviceTokenRepository(handle);
    expect(await repo.listForUsers([])).toEqual([]);
    expect(await repo.timezonesForUsers([])).toEqual(new Map());
    expect(calls).toEqual([]);
  });
});
