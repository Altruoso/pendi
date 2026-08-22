import {
  Tracker,
  type TrackerData,
  type TrackerSignalSpec,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { resultCarrying, runQuery } from "../internal/query";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * The refusals {@link TrackerRepository.logDelta} can come back with.
 *
 * They travel as a VALUE the transaction returns, never as a thrown error:
 * `db.query()` rejects with only the FIRST statement's error, so a sentinel
 * thrown deeper in a batch arrives as the generic "query was not executed due to
 * a failed transaction" and no branch can tell two refusals apart.
 */
type LogOutcome = "ok" | "not-found" | "not-manual";

/**
 * A tracker meta patch, plus the two META fields that must be able to say
 * "cleared". Absent leaves the stored value; `null` removes it. Re-declared
 * rather than intersected, for the reason `TodoPatch` gives next door.
 *
 * `signal` is the third field a person can take off and is NOT one of these: it
 * is a nested object, so it is omitted here and clears through
 * {@link TrackerRepository.setSignal}, which can say `NONE` and mean it.
 */
export type TrackerMetaPatch = Omit<
  Partial<Omit<Tracker, "id" | "data" | "signal">>,
  "target" | "unit"
> & {
  target?: number | null;
  /** `null` drops the unit — an emptied box on a self-logged tracker, or a
   *  switch to an ambient signal that carries no unit of its own. */
  unit?: string | null;
};

/**
 * User-defined trackers — a named metric plus its whole dated series in ONE
 * `data` blob (`counts[YYYY-MM-DD] = n`).
 *
 * **MERGE gotcha:** SurrealDB MERGE recurses into nested objects and CANNOT
 * remove a key, so a retroactive DELETE of a day survives a naive
 * `MERGE {data}`. The series is written WHOLESALE through {@link setData}; only
 * the flat meta fields use MERGE ({@link patch}).
 */
export class TrackerRepository extends BaseRepository {
  protected tableName = "tracker";

  async createFor(userId: string, t: Omit<Tracker, "id">): Promise<Tracker> {
    const created = await this.create({ ...t, user: userId });
    return Tracker.parse(created);
  }

  async listByUser(userId: string): Promise<Tracker[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker WHERE ${USER_WHERE} ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Tracker.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async get(userId: string, id: string): Promise<Tracker | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker WHERE meta::id(id) = $tid AND ${USER_WHERE} LIMIT 1;`,
      { tid: id, uid: userId },
    );
    const parsed = Tracker.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /**
   * Merge flat meta fields. **NEVER pass `data` or `signal` here** — MERGE cannot
   * delete a nested key, so a MERGEd signal keeps a stale `groupId`/`sources`
   * when the source shape changes. Use {@link setData} and {@link setSignal}.
   *
   * An absent key leaves the stored value alone; `target: null` and `unit: null`
   * CLEAR, by the MERGE-stores-a-null mechanism `cohesion.repository.ts`
   * documents. Every other meta field here is set-or-leave — a name and a colour
   * have no removed state a person reaches for.
   */
  async patch(
    userId: string,
    id: string,
    meta: TrackerMetaPatch,
  ): Promise<Tracker | null> {
    await this.db.query(
      `UPDATE tracker MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: meta, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  /**
   * Replace — or REMOVE — the WHOLE signal spec.
   *
   * SET and not MERGE, because a spec is a nested object and MERGE recurses into
   * one: re-pointing a tracker from a reusable group to inline sources would
   * leave the old `groupId` standing beside the new sources. Partial survival of
   * this object IS the bug, which is why it bypasses {@link patch}.
   *
   * **A clear is spelled `NONE`, not `NULL`** — unlike `target`/`unit`, which
   * clear through a MERGE and leave a stripped-on-read null. Being already a SET
   * and already its own statement, this erases the key outright and stamps the
   * row in ONE write, leaving nothing for a later `WHERE signal != NONE` to trip
   * over.
   *
   * `NONE` is a SurrealQL literal that no binding can carry — the JS SDK has no
   * value spelling "no value" — so the clear is a different STATEMENT, with
   * `$signal` left unbound so a null can never reach the row as a value.
   */
  async setSignal(
    userId: string,
    id: string,
    signal: TrackerSignalSpec | null,
    updatedAt: string,
  ): Promise<Tracker | null> {
    const clearing = signal === null;
    const params: Record<string, unknown> = {
      now: updatedAt,
      tid: id,
      uid: userId,
    };
    if (!clearing) params.signal = signal;
    await this.db.query(
      `UPDATE tracker SET signal = ${clearing ? "NONE" : "$signal"}, updatedAt = $now WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      params,
    );
    return this.get(userId, id);
  }

  /** Replace the WHOLE series blob (deletion-safe — dropped date keys vanish). */
  async setData(
    userId: string,
    id: string,
    data: TrackerData,
    updatedAt: string,
  ): Promise<Tracker | null> {
    await this.db.query(
      `UPDATE tracker SET data = $data, updatedAt = $now WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { data, now: updatedAt, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  /**
   * Move ONE day by a signed amount, server-side, in one transaction.
   *
   * The tap, and it exists because {@link setData} cannot be one: writing the
   * series wholesale is a lost update for an INCREMENT, where two taps read `3`,
   * both write `4`, and one is simply gone. A person logs from a phone widget, a
   * browser tab and a chat bot, so the race is not theoretical.
   *
   * **A transaction is necessary but not sufficient.** SurrealDB's optimistic
   * engine REFUSES the loser of a race rather than serialising it, so letting
   * the rejection propagate lands a count of THREE for twelve concurrent +1s on
   * one row. `runQuery` retries the loser, safe precisely because a conflicted
   * batch commits nothing: with it, twelve of twelve land, and thirty-two of
   * thirty-two. Measured on the pinned engine, both ways.
   *
   * Four decisions every door has to agree on:
   *
   * - **The result floors at 0**, so undoing more than you logged is harmless.
   * - **A result of 0 REMOVES the day key**, so the day reads as un-logged
   *   rather than as a deliberate zero — a distinction the heatmap's empty cell
   *   makes and a stored `0` would erase.
   * - **`notes` and every other day survive.** The write touches `data.counts`
   *   only, and inside it exactly one key.
   * - **Only MANUAL trackers accept it**, judged the way `TrackerSource` judges
   *   it: absent, `manual`, or the legacy `self` that preprocess maps forward. A
   *   bare `source = 'manual'` predicate refuses every tracker created before
   *   that rename — live trackers that suddenly cannot be tapped.
   *
   * The two refusals are distinguished from the SAME read, so the API answers
   * 404 and 409 without a second query to tell them apart.
   */
  async logDelta(
    userId: string,
    trackerId: string,
    date: string,
    delta: number,
  ): Promise<{ date: string; value: number } | "not-found" | "not-manual"> {
    const stmts = [
      `LET $rows = (SELECT * FROM tracker
         WHERE meta::id(id) = $tid AND ${USER_WHERE} LIMIT 1);`,
      `LET $t = $rows[0];`,
      // The forward-mapped source set from `TrackerSource`'s preprocess: absent
      // is the schema's default, and `self` is the legacy spelling of `manual`.
      `LET $src = ($t.source ?? 'manual');`,
      // The whole decision as a value, so nothing depends on an error message
      // the client is never shown.
      `LET $outcome = IF array::len($rows) = 0 { 'not-found' }
         ELSE IF ($src != 'manual' AND $src != 'self') { 'not-manual' }
         ELSE { 'ok' };`,
      `LET $counts = ($t.data.counts ?? {});`,
      `LET $next = math::max([0, ($counts[$date] ?? 0) + $delta]);`,
      // `$written` is never read; the LET only matches
      // `FocusStateRepository.stopAndRecord`, whose sibling write needs the
      // expression form. A bare `IF … { UPDATE … };` works inside a transaction
      // too — verified, not assumed.
      //
      // A dynamic KEY without dynamic bracket assignment: `object::from_entries`
      // builds the one-key patch and `object::extend` folds it in, leaving every
      // sibling day — and `notes` — exactly as it was.
      `LET $written = (IF $outcome = 'ok' {
         UPDATE type::record('tracker', $tid) SET
           data.counts = IF $next > 0 {
             object::extend($counts, object::from_entries([[$date, $next]]))
           } ELSE {
             object::remove($counts, [$date])
           },
           updatedAt = $now
       } ELSE { [] });`,
      `RETURN { outcome: $outcome, date: $date, value: $next };`,
    ];
    const results = await runQuery(
      this.db,
      ["BEGIN TRANSACTION;", ...stmts, "COMMIT TRANSACTION;"].join("\n"),
      {
        tid: trackerId,
        uid: userId,
        date,
        delta,
        now: new Date().toISOString(),
      },
    );
    const out = resultCarrying(results, "outcome");
    const outcome = out?.outcome as LogOutcome | undefined;
    if (outcome === "not-found" || outcome === "not-manual") return outcome;
    if (
      outcome !== "ok" ||
      typeof out?.value !== "number" ||
      typeof out?.date !== "string"
    ) {
      // The write may well have COMMITTED — this is past the COMMIT by the time
      // anything is read — so a cheerful `{ value: 0 }` would invent a reading
      // for a day that just changed, and the caller would render it.
      throw new Error(
        `Tracker log returned an unrecognized result for ${trackerId}`,
      );
    }
    return { date: out.date, value: out.value };
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE tracker WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }
}
