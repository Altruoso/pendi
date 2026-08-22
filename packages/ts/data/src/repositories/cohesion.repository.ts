import { ProgressEvent, ProjectCadence, TimeSlice } from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Project cohesion (docs/PROJECTS.md, issue #180): the tables that give the
 * timeline its middle layer and the ledger its single shape.
 *
 * **`user` is written by hand, on every row.** `BaseRepository.create` persists
 * exactly the object it is handed — nothing stamps ownership — and a row that
 * reaches the table without a `user` is invisible to
 * `DELETE <table> WHERE user = $uid`, so it survives account deletion forever
 * carrying whatever free text the person typed.
 *
 * **Rows denormalize a top-level scalar beside their nested object** —
 * `containerId` beside `container`, `subjectId` beside `subject` — for the
 * indexing reasons schema.ts states beside the DEFINEs. Any `patch` that can
 * move the nested reference re-writes the mirror in the SAME statement, so the
 * two can never disagree.
 *
 * **The `user` predicate here is a plain equality**, not the older repositories'
 * `(user = $uid OR user = type::record('user', $uid))`: these tables are new
 * enough that every row is written by a `createFor` below, passing a plain
 * string, so there is nothing legacy to tolerate. Measured, not assumed —
 * `EXPLAIN` on the per-subject read reports `IndexScan` on
 * `progress_event_user_subject` (satisfying `ORDER BY at DESC` by walking it
 * Backward), where the same query with the OR reports a full `TableScan` with a
 * `pre_decode_filter`.
 */

/** A patch that can also CLEAR fields: SurrealDB MERGE stores `null`, and
 *  `plain()` strips NULLs at read, so a nulled field parses as absent. */
type NullablePatch<T> = { [K in keyof T]?: T[K] | null };

/**
 * Time slices — the L2 layer between "a nine-hour workday" and "the task at
 * 11am". A slice is net-zero on the calendar by construction: it subdivides time
 * the person already gave, and never invents hours.
 */
export class TimeSliceRepository extends BaseRepository {
  protected tableName = "time_slice";

  async createFor(
    userId: string,
    slice: Omit<TimeSlice, "id">,
  ): Promise<TimeSlice> {
    const created = await this.create({
      ...slice,
      // The flat mirror the `time_slice_user_container` index reads.
      containerId: slice.container.id,
      user: userId,
    });
    return TimeSlice.parse(created);
  }

  async get(userId: string, id: string): Promise<TimeSlice | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM time_slice WHERE meta::id(id) = $tid AND user = $uid LIMIT 1;`,
      { tid: id, uid: userId },
    );
    const parsed = TimeSlice.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /**
   * Patch a slice. Moving it to another container re-writes `containerId` in the
   * same statement — the mirror is never allowed to lag the object.
   *
   * **`container` and `target` are excluded from the nullable half.** A
   * `container: null` would MERGE a null container while leaving the old
   * `containerId` behind: the row stops parsing, so it vanishes from every list,
   * yet still answers `listByContainer` and `removeByContainer` on the stale id.
   * Neither field has a meaningful cleared state anyway, so the type refuses to
   * represent it rather than the code checking for it.
   */
  async patch(
    userId: string,
    id: string,
    data: NullablePatch<Omit<TimeSlice, "id" | "container" | "target">> &
      Partial<Pick<TimeSlice, "container" | "target">>,
  ): Promise<TimeSlice | null> {
    const payload: Record<string, unknown> = { ...data };
    if (data.container) payload.containerId = data.container.id;
    await this.db.query(
      `UPDATE time_slice MERGE $__data WHERE meta::id(id) = $tid AND user = $uid;`,
      { __data: payload, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE time_slice WHERE meta::id(id) = $tid AND user = $uid;`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<TimeSlice[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM time_slice WHERE user = $uid ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => TimeSlice.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Every slice carved out of one container. */
  async listByContainer(
    userId: string,
    containerId: string,
  ): Promise<TimeSlice[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM time_slice WHERE user = $uid AND containerId = $cid ORDER BY createdAt ASC;`,
      { uid: userId, cid: containerId },
    );
    return (rows ?? [])
      .map((r) => TimeSlice.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Cascade when the container itself goes. A slice of time that no longer
   *  exists is an orphan the user can never reach. */
  async removeByContainer(userId: string, containerId: string): Promise<void> {
    await this.db.query(
      `DELETE time_slice WHERE user = $uid AND containerId = $cid;`,
      { uid: userId, cid: containerId },
    );
  }

  /** Cascade when a slice's TARGET goes. Matches the NESTED field directly: a
   *  rare deletion-time read, where scanning one user's slices beats a second
   *  denormalized column every write would have to maintain. */
  async removeByTarget(userId: string, targetId: string): Promise<void> {
    await this.db.query(
      `DELETE time_slice WHERE user = $uid AND target.id = $tid;`,
      { uid: userId, tid: targetId },
    );
  }
}

/**
 * Cadences — the standing charge on capacity behind "the weekly changelog".
 * Deliberately NOT a step: an unbounded step poisons `capacityFill`'s
 * termination, `chainCompletePct`'s divisor, the CCPM buffer and CPM float all
 * at once.
 *
 * Rows carry BOTH `user` and `projectId`: the first is what account deletion
 * purges by, the second what the project's own deletion cascades by, and
 * dropping either strands rows no repair path can reach.
 */
export class ProjectCadenceRepository extends BaseRepository {
  protected tableName = "project_cadence";

  async createFor(
    userId: string,
    projectId: string,
    cadence: Omit<ProjectCadence, "id" | "projectId">,
  ): Promise<ProjectCadence> {
    const created = await this.create({
      ...cadence,
      projectId,
      user: userId,
    });
    return ProjectCadence.parse(created);
  }

  async get(userId: string, id: string): Promise<ProjectCadence | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project_cadence WHERE meta::id(id) = $tid AND user = $uid LIMIT 1;`,
      { tid: id, uid: userId },
    );
    const parsed = ProjectCadence.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async patch(
    userId: string,
    id: string,
    data: NullablePatch<Omit<ProjectCadence, "id" | "projectId">>,
  ): Promise<ProjectCadence | null> {
    await this.db.query(
      `UPDATE project_cadence MERGE $__data WHERE meta::id(id) = $tid AND user = $uid;`,
      { __data: data, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE project_cadence WHERE meta::id(id) = $tid AND user = $uid;`,
      { tid: id, uid: userId },
    );
  }

  async listByProject(
    userId: string,
    projectId: string,
  ): Promise<ProjectCadence[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project_cadence WHERE user = $uid AND projectId = $pid ORDER BY createdAt ASC;`,
      { uid: userId, pid: projectId },
    );
    return (rows ?? [])
      .map((r) => ProjectCadence.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async listByUser(userId: string): Promise<ProjectCadence[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM project_cadence WHERE user = $uid ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => ProjectCadence.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Cascade with the project: a cadence orphaned by its parent is
   *  unrecoverable, since nothing else can reach it. */
  async removeByProject(userId: string, projectId: string): Promise<void> {
    await this.db.query(
      `DELETE project_cadence WHERE user = $uid AND projectId = $pid;`,
      { uid: userId, pid: projectId },
    );
  }
}

/**
 * Progress events — the one ledger behind `PursuitLogEntry` and
 * `ProjectLogEntry`. APPEND-ONLY: there is no `patch`, because a correction is a
 * negative delta and never an edit.
 *
 * The table most exposed to unbounded growth, and it inherits no cap, so every
 * per-subject read below is shaped to `progress_event_user_subject`'s columns in
 * its order.
 *
 * **Never sum `delta` across rows without converting**: `hours` and `minutes`
 * both live here and differ by 60. `sumProgressMinutes` in `@pendi/types` is the
 * only sanctioned way to add two together.
 */
export class ProgressEventRepository extends BaseRepository {
  protected tableName = "progress_event";

  async appendFor(
    userId: string,
    event: Omit<ProgressEvent, "id">,
  ): Promise<ProgressEvent> {
    const created = await this.create({
      ...event,
      // The flat mirror the `progress_event_user_subject` index reads.
      subjectId: event.subject.id,
      user: userId,
    });
    return ProgressEvent.parse(created);
  }

  /** One subject's history, newest first. The table has no cap, so an unbounded
   *  read of a long-running practice is a memory hazard. */
  async listBySubject(
    userId: string,
    subjectId: string,
    limit = 200,
  ): Promise<ProgressEvent[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM progress_event WHERE user = $uid AND subjectId = $sid ORDER BY at DESC LIMIT $lim;`,
      { uid: userId, sid: subjectId, lim: limit },
    );
    return (rows ?? [])
      .map((r) => ProgressEvent.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Everything the person recorded in a datetime window, newest first. */
  async listByUser(
    userId: string,
    range?: { from?: string; to?: string },
    limit = 200,
  ): Promise<ProgressEvent[]> {
    const clauses = ["user = $uid"];
    const bindings: Record<string, unknown> = { uid: userId, lim: limit };
    if (range?.from) {
      clauses.push("at >= $from");
      bindings.from = range.from;
    }
    if (range?.to) {
      clauses.push("at <= $to");
      bindings.to = range.to;
    }
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM progress_event WHERE ${clauses.join(" AND ")} ORDER BY at DESC LIMIT $lim;`,
      bindings,
    );
    return (rows ?? [])
      .map((r) => ProgressEvent.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Cascade when the subject goes: the ledger outlives individual sessions,
   *  never the thing it was recorded against. */
  async removeBySubject(userId: string, subjectId: string): Promise<void> {
    await this.db.query(
      `DELETE progress_event WHERE user = $uid AND subjectId = $sid;`,
      { uid: userId, sid: subjectId },
    );
  }
}
