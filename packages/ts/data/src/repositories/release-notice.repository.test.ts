import { RecordId } from "surrealdb";
import { describe, expect, it } from "vitest";
import {
  ReleaseNoticeRepository,
  type ReleaseNoticeInput,
} from "./media.repository";

/**
 * Contract tests for the release-notice queue.
 *
 * These exist because of a bug that every green test suite missed: this is the
 * first table with a COMPOSITE (array) record id, and the house
 * `meta::id(id) AS id` idiom cannot round-trip one. SurrealDB returns the id as
 * an array, `BaseRepository.plain` joins it to `"u1:anilist:1:ep:5"`, and
 * `WHERE meta::id(id) IN $ids` then compares an array against those strings and
 * matches NOTHING — so `markSent` updated zero rows while reporting success,
 * nothing ever left `pending`, and the same roll-up re-sent every hour.
 *
 * The queries are asserted at the shape level (a recording fake `DbHandle`), so
 * the regression is caught without a live database: what matters is that rows
 * are addressed by reconstructed RecordIds and never by a stringified id.
 */

interface Call {
  sql: string;
  params: Record<string, unknown>;
}

function repo(results: unknown[][] = []) {
  const calls: Call[] = [];
  let i = 0;
  const db = {
    query: async (sql: string, params: Record<string, unknown> = {}) => {
      calls.push({ sql, params });
      return [results[i++] ?? []];
    },
  };
  const handle = { getDb: () => db as never };
  return { r: new ReleaseNoticeRepository(handle as never), calls };
}

const input = (over: Partial<ReleaseNoticeInput> = {}): ReleaseNoticeInput => ({
  user: "u1",
  provider: "anilist",
  externalId: "1",
  releaseKey: "ep:5",
  title: "Frieren",
  label: "Ep 5",
  releaseAt: "2026-07-20T10:00:00Z",
  ...over,
});

/** The identity of a composite record id, as SurrealDB actually stores it. */
const idOf = (v: unknown) => {
  expect(v).toBeInstanceOf(RecordId);
  const rid = v as RecordId;
  return { table: String(rid.table), id: rid.id };
};

describe("ReleaseNoticeRepository: composite id addressing", () => {
  it("markSent addresses rows by RecordId, never by a stringified id", async () => {
    const { r, calls } = repo();
    await r.markSent([input()], "2026-07-20T12:00:00Z");

    const call = calls[0];
    // The broken form. If either of these ever reappears, the queue silently
    // stops draining and every user gets the same roll-up on repeat.
    expect(call.sql).not.toContain("meta::id(id)");
    expect(call.sql).toContain("UPDATE $rids");

    const rids = call.params.rids as unknown[];
    expect(rids).toHaveLength(1);
    // The id must be the 4-element ARRAY, not "u1:anilist:1:ep:5". The join is
    // lossy anyway: releaseKey itself contains a colon.
    expect(idOf(rids[0])).toEqual({
      table: "release_notice",
      id: ["u1", "anilist", "1", "ep:5"],
    });
    expect(call.params.sentAt).toBe("2026-07-20T12:00:00Z");
  });

  it("markSent is a no-op on an empty batch", async () => {
    const { r, calls } = repo();
    await r.markSent([], "2026-07-20T12:00:00Z");
    expect(calls).toHaveLength(0);
  });

  it("deferMany and deleteMany use the same RecordId addressing", async () => {
    const { r, calls } = repo();
    await r.deferMany([input()], "2026-07-20T13:00:00Z", true);
    await r.deleteMany([input()]);

    expect(calls[0].sql).not.toContain("meta::id(id)");
    expect(calls[0].sql).toContain("attempts = (attempts ?? 0) + 1");
    expect(idOf((calls[0].params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "anilist",
      "1",
      "ep:5",
    ]);

    expect(calls[1].sql).toContain("DELETE $rids");
    expect(idOf((calls[1].params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "anilist",
      "1",
      "ep:5",
    ]);
  });

  it("deferMany only bumps attempts when asked (a healthy wait is not a failure)", async () => {
    const { r, calls } = repo();
    await r.deferMany([input()], "2026-07-20T13:00:00Z", false);
    expect(calls[0].sql).not.toContain("attempts");
    expect(calls[0].sql).toContain("nextAttemptAt = $next");
  });

  it("listPending selects identity COLUMNS, so no id has to round-trip", async () => {
    const { r, calls } = repo([
      [
        {
          user: "u1",
          provider: "anilist",
          externalId: "1",
          releaseKey: "ep:5",
          title: "Frieren",
          label: "Ep 5",
          releaseAt: "2026-07-20T10:00:00Z",
          status: "pending",
          createdAt: "2026-07-20T10:05:00Z",
        },
      ],
    ]);
    const rows = await r.listPending(10, new Date("2026-07-20T12:00:00Z"));

    expect(calls[0].sql).not.toContain("meta::id(id)");
    for (const col of ["user", "provider", "externalId", "releaseKey"]) {
      expect(calls[0].sql).toContain(col);
    }
    // A row read back must carry everything markSent needs to address it again.
    expect(rows[0]).toMatchObject({
      user: "u1",
      provider: "anilist",
      externalId: "1",
      releaseKey: "ep:5",
    });
    const round = repo();
    await round.r.markSent([rows[0]], "2026-07-20T12:00:00Z");
    expect(idOf((round.calls[0].params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "anilist",
      "1",
      "ep:5",
    ]);
  });

  it("listPending excludes rows parked by a backoff", async () => {
    const { r, calls } = repo();
    await r.listPending(10, new Date("2026-07-20T12:00:00Z"));
    expect(calls[0].sql).toContain("nextAttemptAt = NONE OR nextAttemptAt <=");
    expect(calls[0].params.now).toBe("2026-07-20T12:00:00.000Z");
    expect(calls[0].params.lim).toBe(10);
  });
});

describe("ReleaseNoticeRepository: enqueue", () => {
  it("skips notices that already exist and inserts the rest with composite ids", async () => {
    // The existence probe reports the FIRST notice as already queued.
    const existing = new RecordId("release_notice", [
      "u1",
      "anilist",
      "1",
      "ep:5",
    ]);
    const { r, calls } = repo([[{ id: existing }]]);
    await r.enqueueMany([
      input(),
      input({ externalId: "2", releaseKey: "ep:9", title: "Other" }),
    ]);

    // Probe by RecordId (this query was already correct; it is the proof that
    // reconstructed ids round-trip, which is why the writes now copy it).
    expect(calls[0].sql).toContain("WHERE id IN $rids");
    expect(calls[0].params.rids as unknown[]).toHaveLength(2);

    const inserted = calls[1].params.rows as Array<Record<string, unknown>>;
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ externalId: "2", status: "pending" });
    expect(idOf(inserted[0].id).id).toEqual(["u1", "anilist", "2", "ep:9"]);
  });

  it("does not insert at all when everything is already queued", async () => {
    const existing = new RecordId("release_notice", [
      "u1",
      "anilist",
      "1",
      "ep:5",
    ]);
    const { r, calls } = repo([[{ id: existing }]]);
    await r.enqueueMany([input()]);
    expect(calls).toHaveLength(1); // the probe only
  });

  it("falls back to per-row inserts so one duplicate cannot lose the batch", async () => {
    // A racing replica can create a row between the probe and the insert; a
    // batch INSERT aborts wholesale, taking the genuinely-new rows with it.
    const calls: Call[] = [];
    let first = true;
    const db = {
      query: async (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        if (sql.includes("INSERT INTO release_notice $rows")) {
          throw new Error("already exists");
        }
        if (sql.includes("INSERT INTO release_notice $row;") && first) {
          first = false;
          throw new Error("already exists"); // the raced row
        }
        return [[]];
      },
    };
    const r = new ReleaseNoticeRepository({
      getDb: () => db as never,
    } as never);

    await expect(
      r.enqueueMany([
        input(),
        input({ externalId: "2", releaseKey: "ep:9", title: "Other" }),
      ]),
    ).resolves.toBeUndefined();

    const perRow = calls.filter((c) =>
      c.sql.includes("INSERT INTO release_notice $row;"),
    );
    // Both retried individually: the duplicate is swallowed, the new row lands.
    expect(perRow).toHaveLength(2);
    expect(
      idOf((perRow[1].params.row as Record<string, unknown>).id).id,
    ).toEqual(["u1", "anilist", "2", "ep:9"]);
  });
});

describe("ReleaseNoticeRepository: lastSentAtForUsers", () => {
  it("returns the NEWEST delivery per user from one batched query", async () => {
    const { r, calls } = repo([
      [
        { user: "u1", sentAt: "2026-07-18T09:00:00Z" },
        { user: "u2", sentAt: "2026-07-19T09:00:00Z" },
        { user: "u1", sentAt: "2026-07-20T09:00:00Z" },
      ],
    ]);
    const out = await r.lastSentAtForUsers(["u1", "u2"]);

    expect(calls).toHaveLength(1); // batched, never per user
    expect(calls[0].sql).toContain("ORDER BY sentAt ASC");
    // Ascending, so the last row per user wins.
    expect(out.get("u1")).toBe("2026-07-20T09:00:00Z");
    expect(out.get("u2")).toBe("2026-07-19T09:00:00Z");
  });

  it("is a no-op for an empty audience", async () => {
    const { r, calls } = repo();
    expect((await r.lastSentAtForUsers([])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
