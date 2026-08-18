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
 * They travel as a VALUE the transaction returns, not as a thrown error. An
 * earlier revision threw a sentinel and matched it on the way out, which was
 * silently inert: `db.query()` rejects with only the first statement's error,
 * so every refusal arrived as the generic "The query was not executed due to a
 * failed transaction" and no branch could tell them apart (see
 * `internal/query.ts`). A returned discriminant needs no error channel at all.
 */
type LogOutcome = "ok" | "not-found" | "not-manual";

/**
 * A tracker meta patch, plus the two META fields that must be able to say
 * "cleared".
 *
 * They are re-declared rather than intersected, for the reason `TodoPatch`
 * spells out next door: an intersection would narrow `number | null` straight
 * back to `number`, which is the whole bug. Absent leaves the stored value;
 * `null` removes it (see {@link TrackerRepository.patch}).
 *
 * `signal` is the third field a person can take off and is NOT one of these: it
 * is a nested object, so it is omitted here entirely and clears through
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
 * `data` blob (`counts[YYYY-MM-DD] = n`). One row per tracker; every dashboard
 * placement that points at the tracker id shares the same live series (the app
 * layers a reactive cache on top). Same shape on the server and the embedded
 * on-device engine (local parity).
 *
 * MERGE gotcha: SurrealDB MERGE recurses into nested objects and CANNOT remove a
 * key, so a retroactive DELETE of a day would survive a naive `MERGE {data}`.
 * The series is therefore written WHOLESALE via `SET data = $data` ({@link
 * setData}) so a dropped date key really disappears; only the flat meta fields
 * use MERGE ({@link patch}).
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
   * Merge flat meta fields (name/unit/color/target/…). NEVER pass `data` or
   * `signal` here — MERGE can't delete a nested key, so a MERGEd signal would keep
   * a stale `groupId`/`sources` when switching source shapes. Use {@link setData}
   * for the series and {@link setSignal} (which SETs) for the spec.
   *
   * An absent key leaves the stored value alone; an explicit `target: null`
   * CLEARS the daily goal, and `unit: null` clears the unit — which is what
   * those two fields' nullability on `UpdateTrackerRequest` maps onto. Every
   * other meta field here is set-or-leave: a name and a colour have no removed
   * state a person reaches for, and the editor's pickers offer none. The
   * mechanism is the house one, documented on
   * `cohesion.repository.ts` and used verbatim by
   * `TrackerComparisonRepository.patch` for the very same field on the
   * comparison side: MERGE cannot remove a key, but it CAN store a null, and
   * `plain()` strips nulls on read — so a nulled goal comes back absent and
   * `Tracker.parse` sees exactly what "no goal" has always looked like.
   *
   * A second `SET target = NONE` statement would erase the key outright, and it
   * was not chosen: it would split one save into two writes, so a rename that
   * also cleared the goal could half-land. Nothing reads a tracker row except
   * through {@link get}/{@link listByUser}, and both go through `plain()`.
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
   * SET, not MERGE, because a spec is a nested object and MERGE recurses into
   * one: re-pointing a tracker from a reusable group to inline sources would
   * otherwise leave the old `groupId` standing beside the new sources, and
   * vice-versa. Partial survival of this object is the bug, which is why it
   * bypasses {@link patch} entirely.
   *
   * **A clear is spelled `NONE`, not `NULL`, and that is the one place this
   * field parts company with `target`/`unit`.** Those two clear through a MERGE,
   * which stores a NULL that `plain()` strips on read — a route taken because
   * MERGE cannot remove a key at all, and whose one alternative (a second
   * statement, `SET target = NONE`) was rejected on {@link patch} for splitting
   * a single save into two writes that could half-land. Neither constraint
   * survives here: this is already a SET and already its own statement, so
   * `signal = NONE, updatedAt = $now` erases the key AND stamps the row in ONE
   * write. The result is a row byte-identical to a tracker that was never
   * derived, rather than one holding a NULL that only reads as absent because
   * something remembers to strip it — and nothing for a later `WHERE signal !=
   * NONE` to trip over.
   *
   * `NONE` is a SurrealQL literal and cannot be carried by a binding — the JS
   * SDK has no value that spells "no value" — so the clear is a different
   * statement rather than a different `$signal`, and `$signal` is left unbound
   * on that branch so a null can never reach the row as a value.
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
   * This is the tap, and it exists because {@link setData} cannot be one.
   * Writing the series wholesale is the deletion-safe path for an EDIT, and it
   * is a lost update for an INCREMENT: two taps read `3`, both write `4`, and
   * one of them is simply gone. That race is not theoretical here — a person
   * logs from a phone widget, a browser tab and a chat bot, and the whole point
   * of the bot is that it acts while they are somewhere else.
   *
   * So the arithmetic happens where the data is. The row is read, the day is
   * computed and the write applied inside ONE transaction, and the value that
   * comes back is what the row now holds rather than what the caller guessed.
   *
   * **A transaction is necessary but not sufficient.** SurrealDB's optimistic
   * engine refuses the loser of a race rather than serialising it, so under real
   * contention most taps are REJECTED, not merged: twelve concurrent +1s on one
   * row landed a count of THREE when this simply let the rejection propagate.
   * (A single-statement version conflicts the same way — the transaction is not
   * the cause.) `runQuery` retries the loser, which is safe precisely because a
   * conflicted batch commits nothing; with it, twelve of twelve land, and
   * thirty-two of thirty-two. Measured on the pinned engine, both ways.
   *
   * Four decisions worth stating, because every door has to agree on them:
   *
   * - **The result floors at 0**, so undoing more than you logged is harmless.
   * - **A result of 0 REMOVES the day key** (`object::remove`), so the day
   *   reads as un-logged rather than as a deliberate zero — a distinction the
   *   heatmap's empty cell already makes, and one a stored `0` would erase.
   * - **`notes` and every other day survive.** The write touches
   *   `data.counts` only, and inside it exactly one key, so a note about a
   *   different day cannot be collateral.
   * - **Only MANUAL trackers accept it**, and "manual" is judged the way
   *   `TrackerSource` judges it — absent, `manual`, or the legacy `self` that
   *   preprocess maps forward. A bare `source = 'manual'` predicate would have
   *   refused every tracker created before that rename, which is a live tracker
   *   that suddenly cannot be tapped.
   *
   * Returns the day and its new value, or which of the two refusals applies:
   * `'not-found'` (no such tracker for this user) and `'not-manual'` (a derived
   * tracker computes its days from a signal spec, and an external one belongs
   * to the caller that ingests it) are distinguished from the SAME read, so the
   * API can answer 404 and 409 without a second query to tell them apart.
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
      // is the schema's default, and `self` is what `manual` used to be called.
      `LET $src = ($t.source ?? 'manual');`,
      // The whole decision, as a value. Nothing throws, so nothing depends on
      // an error message the client is never shown.
      `LET $outcome = IF array::len($rows) = 0 { 'not-found' }
         ELSE IF ($src != 'manual' AND $src != 'self') { 'not-manual' }
         ELSE { 'ok' };`,
      `LET $counts = ($t.data.counts ?? {});`,
      `LET $next = math::max([0, ($counts[$date] ?? 0) + $delta]);`,
      // The write, gated on that decision. `$written` is never read: the LET is
      // here to match `FocusStateRepository.stopAndRecord`, whose sibling write
      // genuinely needs the expression form to capture its result. A bare
      // `IF … { UPDATE … };` statement works fine inside a transaction — that
      // was checked, after an earlier comment here claimed otherwise on the
      // strength of a probe whose real error was hidden by the generic
      // "failed transaction" message.
      //
      // A dynamic KEY, without dynamic bracket assignment: `object::from_entries`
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
      // The write may well have COMMITTED — this batch is past its COMMIT by the
      // time anything is read. Reporting a cheerful `{ value: 0 }` for a shape
      // nobody recognises would invent a reading for a day that just changed,
      // and the caller would render it. Fail loudly instead.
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
