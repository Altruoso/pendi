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
