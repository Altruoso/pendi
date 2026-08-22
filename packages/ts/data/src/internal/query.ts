import type { Surreal } from "surrealdb";

/**
 * Running a statement batch so that its REAL errors are visible, and so a write
 * another writer beat to the record is retried instead of lost.
 *
 * **Engine/SDK quirk, verified on the pinned pair (surrealdb v3.1.3, SDK
 * 2.0.3):** `db.query()` rejects with only the FIRST statement's error, which
 * for a `BEGIN … COMMIT` batch is always the generic "The query was not executed
 * due to a failed transaction". The retryable wording lands on the COMMIT and
 * nowhere else, so any code inspecting `e.message` to learn why a transaction
 * failed is inert however careful its regex. `db.query(…).responses()` is the
 * only place that truth survives — there is no `query_raw` and no `.responses`
 * on the error in this SDK version.
 *
 * **A retry fires on ONE condition: the engine's explicit conflict wording**,
 * which means the batch committed NOTHING, so re-running is equivalent to
 * running once. Everything else passes straight up — a dropped connection or a
 * timeout is deliberately NOT retried, because those are the AMBIGUOUS failures
 * where the batch may well have committed and nobody can tell.
 * `TrackerRepository.logDelta` is what makes that matter: a signed delta carries
 * no idempotency key, so re-running one that already applied logs the tap twice
 * and the person sees a number they did not tap.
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
 * **Engine quirk, measured on the pinned engine (surrealdb v3.1.3):** 32 ids or
 * fewer plan as a `UnionIndexScan` through the column's index, and **33 flips
 * the whole statement to a full `TableScan`**. The trigger is the LIST LENGTH,
 * not the table size — the same flip happens on a four-row table and a
 * sixty-thousand-row one. On 60k rows a 33-id read costs 26.3 ms unchunked
 * against 5.9 ms chunked; past the cliff, splitting is not a mitigation but
 * simply the faster shape.
 *
 * **EXPLAIN BEFORE YOU SPLIT — this does not apply to every long `IN` list.**
 * The cliff exists only where the id column's OWN index was driving the plan.
 * Where other predicates bind a different index the id list is a filter applied
 * on top, and splitting just repeats that seek once per chunk:
 * `StoryRepository.listActiveByAuthors` and
 * `ReleaseNoticeRepository.lastSentAtForUsers` measured **2.5x SLOWER** chunked
 * at an audience of 80, and `in-list-chunking.test.ts` pins both as
 * single-statement.
 */
export const MAX_IN_LIST = 32;

/**
 * Split `ids` into index-usable chunks, **deduplicated FIRST**.
 *
 * The dedupe is not tidiness: a repeated id would land in two chunks and be
 * answered twice, double-counting wherever a caller appends rather than assigns,
 * and putting one user's rows in two separately ordered answers so "newest wins"
 * stops being true. One id, one chunk, is what lets every caller merge chunk
 * results without re-sorting per user.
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
 * `extra` carries every other binding unchanged. Chunks go out concurrently: the
 * SDK multiplexes them over the one socket it already holds, so this is a
 * pipeline and not a connection storm.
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
