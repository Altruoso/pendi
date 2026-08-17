import type { Surreal } from "surrealdb";

/**
 * Running a statement batch so that its REAL errors are visible, and so a write
 * another writer beat to the record is retried instead of lost.
 *
 * ## Why this exists at all
 *
 * `db.query()` rejects with only the FIRST statement's error. For a
 * `BEGIN … COMMIT` batch that is always the generic
 * `"The query was not executed due to a failed transaction"` — every later
 * statement, including the COMMIT that actually failed, is invisible. Any code
 * that inspects `e.message` to learn WHY a transaction failed is therefore
 * inert, however carefully its regex is written.
 *
 * The SDK's own escape hatch is `db.query(…).responses()`, which resolves to one
 * entry per statement — `{ success, result?, error? }` — instead of throwing.
 * That is the only place the truth survives.
 *
 * Verified against the pinned engine (surrealdb/surrealdb:v3.1.3) with the
 * pinned SDK (surrealdb 2.0.3). Twelve concurrent taps on ONE tracker row:
 *
 * ```
 * x11  stmt#1 QueryError: The query was not executed due to a failed transaction
 * x11  stmt#2 QueryError: The query was not executed due to a failed transaction
 * x11  stmt#3 QueryError: The query was not executed due to a failed transaction
 * x11  stmt#4 QueryError: Cannot COMMIT: Transaction conflict: Resource busy.
 *                          This transaction can be retried
 * ```
 *
 * The retryable wording is on the COMMIT and nowhere else, and `e.message` shows
 * only the first line. There is no `query_raw` and no `.responses` on the error
 * in this SDK version (the whole prototype chain was walked to check).
 *
 * ## Why retrying is safe
 *
 * A retry fires on ONE condition: a statement came back with the engine's
 * explicit conflict wording. SurrealDB refuses the loser of a race outright, so
 * that answer means the batch committed NOTHING — re-running it is exactly
 * equivalent to running it once. Measured on the same engine: 12 concurrent +1
 * taps landed a count of 3 without this, and 12 of 12 with it (32 of 32 at
 * 32-way).
 *
 * Everything else is passed straight up. A rejected promise — a dropped
 * connection, a timeout, an answer that never arrived — is NOT retried here,
 * and that is deliberate: those are the ambiguous failures, where the batch may
 * well have committed and nobody can tell. `TrackerRepository.logDelta` is the
 * caller that makes this matter. A signed delta carries no idempotency key and
 * no version guard, so re-running one that already applied would log the tap
 * twice, and the person would see a number they did not tap. A conflict is safe
 * to repeat precisely because it is the one failure that says, unambiguously,
 * that nothing happened.
 */

/** One statement's outcome, as `.responses()` reports it. */
interface StatementResponse {
  success: boolean;
  result?: unknown;
  error?: { message?: string };
}

/** The engine's own words for "somebody committed first; run it again". */
const RETRYABLE = /Transaction conflict|can be retried|Resource busy/i;

/** The placeholder every statement of a failed transaction reports EXCEPT the
 *  one that actually failed — never worth surfacing when a real error exists. */
const GENERIC = /The query was not executed due to a/i;

const message = (r: StatementResponse): string =>
  String(r.error?.message ?? "");

/**
 * Run `sql`, retrying while the engine says another writer got there first, and
 * failing with the statement's REAL error rather than the batch's first line.
 *
 * Returns one entry per statement, in order, `undefined` where a statement
 * produced no value — read it with {@link resultCarrying} rather than by index,
 * so adding a statement cannot silently re-point a caller at the wrong one.
 */
export async function runQuery(
  db: Surreal,
  sql: string,
  params: Record<string, unknown> = {},
  attempts = 5,
): Promise<unknown[]> {
  let lastConflict: Error | undefined;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) {
      // Jittered, so a burst of tabs and a bot do not re-collide in lockstep.
      await new Promise((r) =>
        setTimeout(r, 10 * attempt + Math.random() * 25),
      );
    }
    const responses = (await db
      .query(sql, params)
      .responses()) as unknown as StatementResponse[];
    const failures = (responses ?? []).filter((r) => r && !r.success);
    if (!failures.length) return (responses ?? []).map((r) => r.result);

    const conflict = failures.find((r) => RETRYABLE.test(message(r)));
    if (conflict) {
      lastConflict = new Error(message(conflict));
      continue;
    }
    // A real failure. Prefer the statement that actually broke over the
    // placeholder its siblings carry — this is the message that was previously
    // impossible to see.
    const real = failures.find((r) => !GENERIC.test(message(r))) ?? failures[0];
    throw new Error(message(real) || "SurrealDB query failed");
  }
  throw (
    lastConflict ??
    new Error("SurrealDB transaction conflict: exhausted retries")
  );
}

/**
 * How many ids one `WHERE <column> IN …` may carry before the planner stops
 * using the index.
 *
 * Measured on the pinned engine (surrealdb/surrealdb:v3.1.3): a list of 32 ids
 * or fewer plans as a `UnionIndexScan` — one `IndexScan` per id, through the
 * column's index — and **33 flips the whole statement to a full `TableScan`**.
 * The trigger is the LIST LENGTH, not the table size: walking the length from 1
 * to 256 shows those two shapes and nothing in between, and the same flip
 * happens on a four-row table and on a sixty-thousand-row one.
 *
 * That makes the naive one-statement batch worst exactly where it matters most,
 * because the audiences that get near the limit are the ones that pass it — a
 * story shared with forty friends, a message to a circle of sixty.
 *
 * Measured, not assumed. Against 60 000 availability rows over 2000 users,
 * reading a date window (SurrealDB's own reported time, medians of seven,
 * identical rows returned every time):
 *
 * ```
 *   audience   one statement   chunked
 *         32          7.4 ms    5.8 ms   <- last indexed length
 *         33         26.3 ms    5.9 ms   <- one more id, 3.6x the cost
 *         80         30.1 ms   12.2 ms
 * ```
 *
 * The single-statement cost barely moves with the audience because it is
 * scanning the whole table either way; the chunked cost tracks the audience,
 * which is the thing actually being asked for. Note that chunking 33 ids beats
 * the unchunked 32 — past the cliff, splitting is not a mitigation, it is
 * simply the faster shape.
 *
 * ## EXPLAIN BEFORE YOU SPLIT — this does not apply to every long `IN` list
 *
 * **Not every batched read in this package chunks, and two deliberately must
 * not.** The cliff exists only where the id column's OWN index was driving the
 * plan. Where the statement's other predicates bind a different index, the id
 * list is a filter the planner applies on top, there is no cliff to fall off,
 * and splitting merely repeats that same seek once per chunk.
 *
 * The reads that chunk — availability marks, both device-token reads, the
 * deleted-account tombstones, open companions, integration links — each plan as
 * a `UnionIndexScan` through the `user` index. `StoryRepository.listActiveByAuthors`
 * (served by `story_active`) and `ReleaseNoticeRepository.lastSentAtForUsers`
 * (served by `release_notice_status`) do not, and chunking them measured **2.5x
 * SLOWER** at an audience of 80. Both are pinned as single-statement by
 * `in-list-chunking.test.ts`, with the numbers on the methods themselves.
 *
 * So: EXPLAIN the statement first. If the plan already ignores the id column's
 * index, splitting is a regression wearing the costume of this fix.
 */
export const MAX_IN_LIST = 32;

/**
 * Split `ids` into index-usable chunks, deduplicated FIRST.
 *
 * The dedupe is not tidiness. A repeated id would otherwise land in two chunks
 * and be answered twice, which double-counts wherever a caller appends rather
 * than assigns — and, for the readers that resolve one value per user by taking
 * the last row of an ordered result, it puts that user's rows in two separately
 * ordered answers, so "newest wins" stops being true. One id, one chunk, is
 * what lets every caller below merge chunk results without re-sorting per user.
 */
export function chunkIds(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += MAX_IN_LIST) {
    chunks.push(unique.slice(i, i + MAX_IN_LIST));
  }
  return chunks;
}

/**
 * Run one `IN`-list read per chunk and concatenate the first statement's rows.
 *
 * `sql` must reference the id list through the parameter named `param`, and
 * `extra` carries every other binding unchanged. The chunks go out concurrently
 * rather than in a loop: the SDK multiplexes them over the one socket it already
 * holds, so this is a pipeline and not a connection storm, while a serial loop
 * would pay a full round trip per chunk.
 *
 * **Row ORDER across chunks is not the query's.** Each chunk applies its own
 * `ORDER BY`, and this concatenates the answers in chunk order, so a caller that
 * needs a total ordering has to restore it after merging. A caller that only
 * needs an order WITHIN each user is already safe, because {@link chunkIds}
 * guarantees a user's rows never span two chunks.
 */
export async function queryInChunks<T>(
  db: Surreal,
  ids: readonly string[],
  param: string,
  sql: string,
  extra: Record<string, unknown> = {},
): Promise<T[]> {
  const chunks = chunkIds(ids);
  if (!chunks.length) return [];
  const answers = await Promise.all(
    chunks.map((chunk) => db.query<[T[]]>(sql, { ...extra, [param]: chunk })),
  );
  return answers.flatMap(([rows]) => rows ?? []);
}

/**
 * The result of the last statement that produced a plain object carrying `key`.
 *
 * Statement results are addressed by WHAT THEY CARRY rather than by position:
 * `BEGIN` and `COMMIT` each occupy a slot, so index arithmetic silently
 * re-points the moment a statement is added, and that is a bug no type catches.
 */
export function resultCarrying(
  results: readonly unknown[],
  key: string,
): Record<string, unknown> | null {
  for (let i = results.length - 1; i >= 0; i--) {
    const r = results[i];
    if (r && typeof r === "object" && !Array.isArray(r) && key in r) {
      return r as Record<string, unknown>;
    }
  }
  return null;
}
