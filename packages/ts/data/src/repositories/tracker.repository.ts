import {
  Tracker,
  type TrackerData,
  type TrackerSignalSpec,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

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

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE tracker WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }
}
