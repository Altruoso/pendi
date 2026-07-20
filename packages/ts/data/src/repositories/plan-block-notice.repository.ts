import { RecordId } from "surrealdb";
import { BaseRepository } from "../base.repository";

/**
 * One queued "this block is about to start" nudge.
 *
 * NOTE there is deliberately no `id` field, for exactly the reason documented on
 * `ReleaseNoticeRow`: this table uses a COMPOSITE (array) record id, and the
 * house `meta::id(id) AS id` idiom cannot round-trip one. SurrealDB returns the
 * id as an array, `BaseRepository.plain` joins it into `"u1:2026-07-20:uid"`,
 * and feeding that string back into `WHERE meta::id(id) IN $ids` matches
 * NOTHING — silently, so a write reports success while updating zero rows and
 * the same nudge re-sends every sweep. Every query here therefore addresses rows
 * by a RECONSTRUCTED {@link RecordId} built from the three identity columns.
 *
 * The id is `[user, date, uid]`: one nudge per user, per LOCAL day, per block.
 * That is what makes reconciliation natural — a re-materialization of the same
 * day addresses exactly the same rows, so a block that moved updates in place
 * and a block that vanished is deleted, with no chance of a duplicate.
 */
export interface PlanBlockNoticeRow {
  user: string;
  /** The user's LOCAL date (YYYY-MM-DD) the block belongs to. */
  date: string;
  /** The plan block's `uid` — stable across re-generation of the same day. */
  uid: string;
  /** Block title at materialization time, for the copy. */
  title: string;
  /** The block's start instant (ISO, a REAL instant). Also the staleness
   *  bound: past this, an "about to start" nudge would be a plain lie, so it is
   *  dropped. */
  startAt: string;
  /** The same moment as the user reads it off their own wall clock ("14:00").
   *  Carried explicitly because `startAt` is a true instant: formatting it back
   *  would print a UTC hour, and the copy names a time the user must recognise
   *  as the one on their plan. */
  startLocal: string;
  /** When the nudge should go out — `startAt` minus the block's lead. */
  notifyAt: string;
  /** Minutes of head start this row was built with. */
  leadMin: number;
  status: "pending" | "sent";
  createdAt: string;
  sentAt?: string;
  /** Failed delivery attempts so far — drives the backoff that keeps a
   *  permanently unreachable row from squatting at the head of the work-list. */
  attempts?: number;
  /** Not eligible for delivery before this instant (backoff parking). */
  nextAttemptAt?: string;
}

/** The three columns that ARE the record id. */
export type PlanBlockNoticeKey = Pick<
  PlanBlockNoticeRow,
  "user" | "date" | "uid"
>;

/** What the materialization pass knows about a block it wants to announce. */
export type PlanBlockNoticeInput = Pick<
  PlanBlockNoticeRow,
  | "user"
  | "date"
  | "uid"
  | "title"
  | "startAt"
  | "startLocal"
  | "notifyAt"
  | "leadMin"
>;

/** One local day marked as materialized, so the daily pass runs once and not
 *  once per sweep. Durable on purpose: a cache-held marker would evaporate on a
 *  Valkey blip and re-generate every user's plan every five minutes. */
export interface PlanNoticeRunRow {
  user: string;
  date: string;
  materializedAt: string;
}

/**
 * The durable queue for per-block "about to start" nudges, plus the per-day
 * materialization marker that feeds it.
 *
 * This is the source of truth for both "do we owe this nudge" and "have we
 * already given it" — deliberately NOT the cache: CacheService returns null on
 * any Valkey error, silently drops failed writes, and degrades to a per-process
 * Map when VALKEY_URL is unset, so cache-held markers would mean duplicate
 * pushes from every replica. Valkey stays the cross-replica TICK LOCK only.
 */
export class PlanBlockNoticeRepository extends BaseRepository {
  protected tableName = "plan_block_notice";
  private static readonly RUN_TABLE = "plan_notice_run";

  /** Identity columns always selected explicitly — never `meta::id(id)`, which
   *  cannot round-trip a composite id (see {@link PlanBlockNoticeRow}). */
  private static readonly FIELDS =
    "user, date, uid, title, startAt, startLocal, notifyAt, leadMin, status, createdAt, sentAt, attempts, nextAttemptAt";

  private toRow(row: unknown): PlanBlockNoticeRow | null {
    const p = this.plain(row);
    if (!p || typeof p.user !== "string" || typeof p.uid !== "string") {
      return null;
    }
    return p as unknown as PlanBlockNoticeRow;
  }

  /** Natural composite id: one nudge per user per local day per block. */
  private ridFor(n: PlanBlockNoticeKey): RecordId {
    return new RecordId(this.tableName, [n.user, n.date, n.uid]);
  }

  private runRid(user: string, date: string): RecordId {
    return new RecordId(PlanBlockNoticeRepository.RUN_TABLE, [user, date]);
  }

  /** Everything currently queued for one user's local day, in any status. */
  async listForDay(user: string, date: string): Promise<PlanBlockNoticeRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${PlanBlockNoticeRepository.FIELDS} FROM plan_block_notice
        WHERE user = $user AND date = $date;`,
      { user, date },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /**
   * Make the queue for one user's local day match `desired` exactly.
   *
   * This is the whole reconciliation story, and the reason the id is
   * `[user, date, uid]`:
   *  - a block that is newly flagged is INSERTed;
   *  - a block that MOVED (or was retitled, or had its lead changed) has its
   *    still-pending row UPDATEd in place, so the nudge follows the plan;
   *  - a block that was unflagged, deleted, or excluded has its pending row
   *    DELETEd, so a nudge is never given for something that is no longer there;
   *  - a row already `sent` is left strictly alone. We told them; re-arming it
   *    because the block later shifted would nudge twice for one block.
   */
  async reconcileDay(
    user: string,
    date: string,
    desired: PlanBlockNoticeInput[],
    now = new Date(),
  ): Promise<{ added: number; updated: number; removed: number }> {
    const existing = await this.listForDay(user, date);
    const byUid = new Map(existing.map((r) => [r.uid, r]));
    const wanted = new Map(desired.map((d) => [d.uid, d]));

    const fresh: Array<Record<string, unknown>> = [];
    let updated = 0;
    const nowIso = now.toISOString();

    for (const [uid, want] of wanted) {
      const have = byUid.get(uid);
      if (!have) {
        fresh.push({
          id: this.ridFor(want),
          ...want,
          status: "pending" as const,
          createdAt: nowIso,
          attempts: 0,
        });
        continue;
      }
      if (have.status === "sent") continue; // already told; never re-arm
      const same =
        have.notifyAt === want.notifyAt &&
        have.startAt === want.startAt &&
        have.title === want.title &&
        have.startLocal === want.startLocal &&
        have.leadMin === want.leadMin;
      if (same) continue;
      // The plan moved under a pending nudge. Follow it, and clear any backoff
      // parking: this is effectively a new moment, not a retry of the old one.
      await this.db.query(
        `UPDATE $rid SET title = $title, startAt = $startAt,
           startLocal = $startLocal, notifyAt = $notifyAt, leadMin = $leadMin,
           nextAttemptAt = NONE;`,
        {
          rid: this.ridFor(want),
          title: want.title,
          startAt: want.startAt,
          startLocal: want.startLocal,
          notifyAt: want.notifyAt,
          leadMin: want.leadMin,
        },
      );
      updated += 1;
    }

    // Pending rows nobody wants any more (unflagged, moved off the day, or the
    // block is simply gone).
    const stale = existing.filter(
      (r) => r.status === "pending" && !wanted.has(r.uid),
    );
    if (stale.length) await this.deleteMany(stale);

    if (fresh.length) {
      try {
        await this.db.query(`INSERT INTO plan_block_notice $rows;`, {
          rows: fresh,
        });
      } catch {
        // A batch INSERT that hits one duplicate aborts the WHOLE statement,
        // losing the genuinely-new rows beside it. Two replicas can race here
        // (the Valkey tick lock degrades to per-process when VALKEY_URL is
        // unset), so retry row by row and swallow only the duplicates.
        for (const row of fresh) {
          try {
            await this.db.query(`INSERT INTO plan_block_notice $row;`, { row });
          } catch {
            /* already there — that is the point of the guard */
          }
        }
      }
    }

    await this.markMaterialized(user, date, nowIso);
    return { added: fresh.length, updated, removed: stale.length };
  }

  /**
   * Nudges that are due and still eligible, soonest first. Rows parked by
   * {@link deferMany} are excluded until their backoff expires, so a user who
   * can never be reached cannot starve everyone behind them.
   */
  async listDue(now = new Date(), limit = 5000): Promise<PlanBlockNoticeRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT ${PlanBlockNoticeRepository.FIELDS} FROM plan_block_notice
        WHERE status = 'pending'
          AND notifyAt <= $now
          AND (nextAttemptAt = NONE OR nextAttemptAt <= $now)
        ORDER BY notifyAt ASC LIMIT $lim;`,
      { now: now.toISOString(), lim: Math.max(1, Math.floor(limit)) },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /**
   * Flip a delivered batch to `sent` (only ever called after a REAL delivery).
   * Addresses rows by reconstructed RecordId: the `WHERE meta::id(id) IN $ids`
   * form matches zero rows against a composite id, so nothing would ever leave
   * `pending` and the same nudge would re-send every sweep.
   */
  async markSent(keys: PlanBlockNoticeKey[], sentAt: string): Promise<void> {
    if (!keys.length) return;
    await this.db.query(
      `UPDATE $rids SET status = 'sent', sentAt = $sentAt, nextAttemptAt = NONE;`,
      { rids: keys.map((k) => this.ridFor(k)), sentAt },
    );
  }

  /** Park rows that could not be delivered this sweep. Same RecordId
   *  addressing as {@link markSent}. */
  async deferMany(
    keys: PlanBlockNoticeKey[],
    nextAttemptAt: string,
    bumpAttempts: boolean,
  ): Promise<void> {
    if (!keys.length) return;
    const set = bumpAttempts
      ? "attempts = (attempts ?? 0) + 1, nextAttemptAt = $next"
      : "nextAttemptAt = $next";
    await this.db.query(`UPDATE $rids SET ${set};`, {
      rids: keys.map((k) => this.ridFor(k)),
      next: nextAttemptAt,
    });
  }

  /** Drop rows we no longer owe (unflagged, block gone, or the moment passed). */
  async deleteMany(keys: PlanBlockNoticeKey[]): Promise<void> {
    if (!keys.length) return;
    await this.db.query(`DELETE $rids;`, {
      rids: keys.map((k) => this.ridFor(k)),
    });
  }

  /** Has this user's local day already been materialized? */
  async materializedDates(user: string, dates: string[]): Promise<Set<string>> {
    if (!dates.length) return new Set();
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT date FROM plan_notice_run WHERE id IN $rids;`,
      { rids: dates.map((d) => this.runRid(user, d)) },
    );
    const out = new Set<string>();
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (p && typeof p.date === "string") out.add(p.date);
    }
    return out;
  }

  /** Batched: which (user, date) pairs are already materialized. */
  async materializedPairs(
    pairs: Array<{ user: string; date: string }>,
  ): Promise<Set<string>> {
    if (!pairs.length) return new Set();
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT user, date FROM plan_notice_run WHERE id IN $rids;`,
      { rids: pairs.map((p) => this.runRid(p.user, p.date)) },
    );
    const out = new Set<string>();
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (p && typeof p.user === "string" && typeof p.date === "string") {
        out.add(`${p.user}|${p.date}`);
      }
    }
    return out;
  }

  /**
   * Every local date this user has already had materialized, from `fromDate`
   * onward. The standing schedule changing invalidates all of them at once (a
   * recurring block's `notifyAtStart` lives on the master), and only the days
   * we have actually built rows for can hold a stale nudge.
   */
  async materializedDatesFrom(
    user: string,
    fromDate: string,
    limit = 60,
  ): Promise<string[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT date FROM plan_notice_run
        WHERE user = $user AND date >= $from
        ORDER BY date ASC LIMIT $lim;`,
      { user, from: fromDate, lim: Math.max(1, Math.floor(limit)) },
    );
    const out: string[] = [];
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (p && typeof p.date === "string") out.push(p.date);
    }
    return out;
  }

  private async markMaterialized(
    user: string,
    date: string,
    at: string,
  ): Promise<void> {
    await this.db.query(
      `UPSERT $rid SET user = $user, date = $date, materializedAt = $at;`,
      { rid: this.runRid(user, date), user, date, at },
    );
  }

  /**
   * Drop settled rows and old run markers. A nudge whose moment has passed is
   * worthless (never "about to start" after the fact), so pending rows are
   * pruned aggressively against their own `startAt`, not a fixed age.
   */
  async prune(now = new Date(), sentDays = 14, runDays = 14): Promise<number> {
    const nowIso = now.toISOString();
    const staleSent = new Date(
      now.getTime() - sentDays * 86_400_000,
    ).toISOString();
    const staleRun = new Date(
      now.getTime() - runDays * 86_400_000,
    ).toISOString();
    const [dropped] = await this.db.query<[unknown[]]>(
      `DELETE plan_block_notice WHERE status = 'pending' AND startAt < $now RETURN BEFORE;
       DELETE plan_block_notice WHERE status = 'sent' AND sentAt < $staleSent;
       DELETE plan_notice_run WHERE materializedAt < $staleRun;`,
      { now: nowIso, staleSent, staleRun },
    );
    return (dropped ?? []).length;
  }
}
