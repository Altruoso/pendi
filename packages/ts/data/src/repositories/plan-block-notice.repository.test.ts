import { RecordId } from "surrealdb";
import { describe, expect, it } from "vitest";
import {
  PlanBlockNoticeRepository,
  type PlanBlockNoticeInput,
  type PlanBlockNoticeRow,
} from "./plan-block-notice.repository";

/**
 * Contract tests for the plan-block nudge queue.
 *
 * These exist because of a bug the release queue shipped and had to fix: this
 * table uses a COMPOSITE (array) record id, and the house `meta::id(id) AS id`
 * idiom cannot round-trip one. SurrealDB returns the id as an array,
 * `BaseRepository.plain` joins it into `"u1:2026-07-20:b1"`, and
 * `WHERE meta::id(id) IN $ids` then compares an array against those strings and
 * matches NOTHING — silently. `markSent` would update zero rows while reporting
 * success, nothing would ever leave `pending`, and the same nudge would re-send
 * every five minutes.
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
  return { r: new PlanBlockNoticeRepository(handle as never), calls };
}

const input = (
  over: Partial<PlanBlockNoticeInput> = {},
): PlanBlockNoticeInput => ({
  user: "u1",
  date: "2026-07-20",
  uid: "b1",
  title: "Deep work",
  startAt: "2026-07-20T14:00:00.000Z",
  startLocal: "14:00",
  notifyAt: "2026-07-20T13:50:00.000Z",
  leadMin: 10,
  ...over,
});

const stored = (
  over: Partial<PlanBlockNoticeRow> = {},
): PlanBlockNoticeRow => ({
  ...input(),
  status: "pending",
  createdAt: "2026-07-20T07:00:00.000Z",
  attempts: 0,
  ...over,
});

/** The identity of a composite record id, as SurrealDB actually stores it. */
const idOf = (v: unknown) => {
  expect(v).toBeInstanceOf(RecordId);
  const rid = v as RecordId;
  return { table: String(rid.table), id: rid.id };
};

describe("PlanBlockNoticeRepository: composite id addressing", () => {
  it("markSent addresses rows by RecordId, never by a stringified id", async () => {
    const { r, calls } = repo();
    await r.markSent([stored()], "2026-07-20T13:52:00Z");

    const call = calls[0];
    // The broken form. If either reappears, the queue silently stops draining
    // and the user is nudged about the same block every five minutes.
    expect(call.sql).not.toContain("meta::id(id)");
    expect(call.sql).toContain("UPDATE $rids");

    const rids = call.params.rids as unknown[];
    expect(rids).toHaveLength(1);
    expect(idOf(rids[0])).toEqual({
      table: "plan_block_notice",
      id: ["u1", "2026-07-20", "b1"],
    });
    expect(call.params.sentAt).toBe("2026-07-20T13:52:00Z");
  });

  it("markSent is a no-op on an empty batch", async () => {
    const { r, calls } = repo();
    await r.markSent([], "2026-07-20T13:52:00Z");
    expect(calls).toHaveLength(0);
  });

  it("deferMany and deleteMany use the same RecordId addressing", async () => {
    const { r, calls } = repo();
    await r.deferMany([stored()], "2026-07-20T13:57:00Z", true);
    await r.deleteMany([stored()]);

    expect(calls[0].sql).not.toContain("meta::id(id)");
    expect(calls[0].sql).toContain("attempts = (attempts ?? 0) + 1");
    expect(idOf((calls[0].params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "2026-07-20",
      "b1",
    ]);

    expect(calls[1].sql).toContain("DELETE $rids");
    expect(idOf((calls[1].params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "2026-07-20",
      "b1",
    ]);
  });

  it("deferMany only bumps attempts when asked (a healthy wait is not a failure)", async () => {
    const { r, calls } = repo();
    await r.deferMany([stored()], "2026-07-20T13:57:00Z", false);
    expect(calls[0].sql).not.toContain("attempts");
    expect(calls[0].sql).toContain("nextAttemptAt = $next");
  });

  it("listDue selects identity COLUMNS, so no id has to round-trip", async () => {
    const { r, calls } = repo([[stored()]]);
    const rows = await r.listDue(new Date("2026-07-20T13:52:00Z"), 10);

    expect(calls[0].sql).not.toContain("meta::id(id)");
    for (const col of ["user", "date", "uid"]) {
      expect(calls[0].sql).toContain(col);
    }
    // A row read back must carry everything markSent needs to address it again.
    expect(rows[0]).toMatchObject({
      user: "u1",
      date: "2026-07-20",
      uid: "b1",
    });
    const round = repo();
    await round.r.markSent([rows[0]], "2026-07-20T13:52:00Z");
    expect(idOf((round.calls[0].params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "2026-07-20",
      "b1",
    ]);
  });

  it("listDue only returns nudges whose moment has arrived and are not parked", async () => {
    const { r, calls } = repo();
    await r.listDue(new Date("2026-07-20T13:52:00Z"), 10);
    expect(calls[0].sql).toContain("notifyAt <= $now");
    expect(calls[0].sql).toContain("nextAttemptAt = NONE OR nextAttemptAt <=");
    expect(calls[0].sql).toContain("ORDER BY notifyAt ASC");
    expect(calls[0].params.now).toBe("2026-07-20T13:52:00.000Z");
  });
});

describe("PlanBlockNoticeRepository: reconcileDay", () => {
  it("inserts a newly flagged block with a composite id", async () => {
    // reads: listForDay (empty) → INSERT → UPSERT marker
    const { r, calls } = repo([[]]);
    const out = await r.reconcileDay("u1", "2026-07-20", [input()]);

    expect(out).toMatchObject({ added: 1, updated: 0, removed: 0 });
    const insert = calls.find((c) => c.sql.includes("INSERT INTO"));
    const rows = insert?.params.rows as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", startLocal: "14:00" });
    expect(idOf(rows[0].id).id).toEqual(["u1", "2026-07-20", "b1"]);
  });

  it("updates in place when the block moved, and clears the backoff", async () => {
    const { r, calls } = repo([
      [stored({ nextAttemptAt: "2026-07-20T13:57:00Z", attempts: 1 })],
    ]);
    const out = await r.reconcileDay("u1", "2026-07-20", [
      input({ notifyAt: "2026-07-20T15:50:00.000Z", startLocal: "16:00" }),
    ]);

    expect(out).toMatchObject({ added: 0, updated: 1, removed: 0 });
    const update = calls.find((c) => c.sql.includes("UPDATE $rid SET"));
    expect(update?.sql).toContain("nextAttemptAt = NONE");
    expect(update?.params.startLocal).toBe("16:00");
    expect(idOf(update?.params.rid).id).toEqual(["u1", "2026-07-20", "b1"]);
  });

  it("leaves an unchanged row completely alone", async () => {
    const { r, calls } = repo([[stored()]]);
    const out = await r.reconcileDay("u1", "2026-07-20", [input()]);
    expect(out).toMatchObject({ added: 0, updated: 0, removed: 0 });
    expect(calls.some((c) => c.sql.includes("UPDATE $rid SET"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("INSERT INTO"))).toBe(false);
  });

  it("deletes a pending row nobody wants any more", async () => {
    const { r, calls } = repo([[stored()]]);
    const out = await r.reconcileDay("u1", "2026-07-20", []);
    expect(out).toMatchObject({ removed: 1 });
    const del = calls.find((c) => c.sql.includes("DELETE $rids"));
    expect(idOf((del?.params.rids as unknown[])[0]).id).toEqual([
      "u1",
      "2026-07-20",
      "b1",
    ]);
  });

  it("never re-arms or deletes a row that was already sent", async () => {
    // We told them. A block that later moves must not nudge a second time, and
    // must not be deleted either (the `sent` row IS the durable dedupe).
    const { r, calls } = repo([
      [stored({ status: "sent", sentAt: "2026-07-20T13:50:00Z" })],
    ]);
    const out = await r.reconcileDay("u1", "2026-07-20", [
      input({ notifyAt: "2026-07-20T15:50:00.000Z" }),
    ]);
    expect(out).toMatchObject({ added: 0, updated: 0, removed: 0 });
    expect(calls.some((c) => c.sql.includes("UPDATE $rid SET"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("DELETE"))).toBe(false);
  });

  it("marks the day materialized so the daily pass runs once", async () => {
    const { r, calls } = repo([[]]);
    await r.reconcileDay("u1", "2026-07-20", []);
    const mark = calls.find((c) => c.sql.includes("UPSERT $rid"));
    expect(idOf(mark?.params.rid)).toEqual({
      table: "plan_notice_run",
      id: ["u1", "2026-07-20"],
    });
  });

  it("falls back to per-row inserts so one duplicate cannot lose the batch", async () => {
    // A racing replica can create a row between the read and the insert; a
    // batch INSERT aborts wholesale, taking the genuinely-new rows with it.
    const calls: Call[] = [];
    let first = true;
    const db = {
      query: async (sql: string, params: Record<string, unknown> = {}) => {
        calls.push({ sql, params });
        if (sql.includes("INSERT INTO plan_block_notice $rows")) {
          throw new Error("already exists");
        }
        if (sql.includes("INSERT INTO plan_block_notice $row;") && first) {
          first = false;
          throw new Error("already exists"); // the raced row
        }
        return [[]];
      },
    };
    const r = new PlanBlockNoticeRepository({
      getDb: () => db as never,
    } as never);

    await expect(
      r.reconcileDay("u1", "2026-07-20", [
        input(),
        input({ uid: "b2", title: "Piano" }),
      ]),
    ).resolves.toMatchObject({ added: 2 });

    const perRow = calls.filter((c) =>
      c.sql.includes("INSERT INTO plan_block_notice $row;"),
    );
    // Both retried individually: the duplicate is swallowed, the new row lands.
    expect(perRow).toHaveLength(2);
    expect(
      idOf((perRow[1].params.row as Record<string, unknown>).id).id,
    ).toEqual(["u1", "2026-07-20", "b2"]);
  });
});

describe("PlanBlockNoticeRepository: materializedPairs", () => {
  it("probes run markers by RecordId, batched", async () => {
    const { r, calls } = repo([[{ user: "u1", date: "2026-07-20" }]]);
    const out = await r.materializedPairs([
      { user: "u1", date: "2026-07-20" },
      { user: "u2", date: "2026-07-20" },
    ]);
    expect(calls).toHaveLength(1); // batched, never per user
    expect(calls[0].sql).toContain("WHERE id IN $rids");
    expect(out.has("u1|2026-07-20")).toBe(true);
    expect(out.has("u2|2026-07-20")).toBe(false);
  });

  it("is a no-op for an empty batch", async () => {
    const { r, calls } = repo();
    expect((await r.materializedPairs([])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("PlanBlockNoticeRepository: materializedDatesFrom", () => {
  it("returns upcoming materialized days, so a schedule change can reconcile them all", () => {
    // A recurring block's notifyAtStart lives on the MASTER schedule, so a
    // schedule edit invalidates every already-built day at once.
    const { r, calls } = repo([
      [{ date: "2026-07-20" }, { date: "2026-07-21" }],
    ]);
    return r.materializedDatesFrom("u1", "2026-07-20").then((out) => {
      expect(calls[0].sql).toContain("date >= $from");
      expect(calls[0].sql).toContain("ORDER BY date ASC");
      expect(calls[0].params.from).toBe("2026-07-20");
      expect(out).toEqual(["2026-07-20", "2026-07-21"]);
    });
  });
});

describe("PlanBlockNoticeRepository: prune", () => {
  it("expires pending nudges against their own start, not a fixed age", async () => {
    // A nudge whose block has begun is worthless — it can never be "about to
    // start" again, so it must not linger waiting for an age-based sweep.
    const { r, calls } = repo([[stored(), stored({ uid: "b2" })]]);
    const dropped = await r.prune(new Date("2026-07-20T18:00:00Z"));
    expect(calls[0].sql).toContain("status = 'pending' AND startAt < $now");
    expect(calls[0].sql).toContain("RETURN BEFORE");
    expect(calls[0].params.now).toBe("2026-07-20T18:00:00.000Z");
    expect(dropped).toBe(2);
  });
});
