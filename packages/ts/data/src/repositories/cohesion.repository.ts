import {
  Achievement,
  ProgressEvent,
  ProjectCadence,
  TimeSlice,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Project cohesion (docs/PROJECTS.md, issue #180): the four tables that give
 * the timeline its middle layer and the ledger its single shape —
 * `time_slice`, `project_cadence`, `achievement`, `progress_event`.
 *
 * Two conventions hold across every repository in this file, and both are
 * load-bearing rather than stylistic:
 *
 * **1. `user` is written by hand, on every row.** `BaseRepository.create`
 * persists exactly the object it is handed — nothing stamps ownership. A row
 * that reaches the table without a `user` is invisible to
 * `DELETE <table> WHERE user = $uid`, so it survives account deletion forever,
 * carrying whatever free text the person typed. `ProjectCadence.projectId`'s
 * docstring narrates the proven version of that bug; every `createFor` below
 * passes `user` explicitly for exactly that reason.
 *
 * **2. Rows denormalize a top-level scalar beside their nested object** —
 * `containerId` beside `container`, `subjectId` beside `subject` — the way
 * `project_step` stores a flat `projectId`. SurrealDB cannot index into a
 * nested field for these reads, and the composite indexes are named
 * `<table>_user_<col>` because the planner picks between candidates by NAME
 * ORDER: a composite sorting before the single-column `<table>_user` is
 * silently never chosen and every read degrades to a scan of the user's whole
 * table. Any `patch` that can move the nested reference re-writes the mirror in
 * the same statement, so the two can never disagree.
 *
 * **Why the `user` predicate here is a plain equality.** The older repositories
 * match `(user = $uid OR user = type::record('user', $uid))` to tolerate legacy
 * rows written when `user` held a RecordId. These four tables are new: every
 * row that will ever exist in them is written by the `createFor` methods below,
 * which pass a plain string, so there is nothing legacy to tolerate.
 *
 * This is not a style preference — it was measured. `EXPLAIN` on the per-subject
 * read below reports `IndexScan` on `progress_event_user_subject` (and it even
 * satisfies the `ORDER BY at DESC` by walking the index Backward). The same
 * query with the OR reports a full `TableScan` with a `pre_decode_filter`. On
 * the one table in this file with no cap on its growth, that difference is the
 * whole point of the index existing.
 */

/** A patch that can also CLEAR fields: SurrealDB MERGE stores `null`, and
 *  `plain()` strips NULLs at read, so a nulled field parses as absent. */
type NullablePatch<T> = { [K in keyof T]?: T[K] | null };

// ── Time slices: the declared split of time already committed ────────────────

/**
 * Time slices — the L2 layer between "a nine-hour workday" and "the task at
 * 11am". A slice is net-zero on the calendar by construction: it subdivides
 * time the person already gave, and never invents hours.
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
   * Patch a slice. Moving it to another container re-writes `containerId` in
   * the same statement — the mirror is never allowed to lag the object.
   *
   * `container` and `target` are excluded from the nullable half deliberately.
   * A `container: null` would MERGE a null container while leaving the old
   * `containerId` behind: the row stops parsing, so it vanishes from every
   * list, yet still answers `listByContainer` and `removeByContainer` on the
   * stale id — invisible and not quite deleted. Neither field has a meaningful
   * "cleared" state anyway (a slice with no container is not a slice), so the
   * type refuses to represent it rather than the code checking for it.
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

  /** Every slice carved out of one container — the `time_slice_user_container`
   *  read, and the reason the flat `containerId` column exists. */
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

  /** Cascade when the container itself goes (a commitment dropped from the
   *  profile, a pursuit deleted). A slice of time that no longer exists is an
   *  orphan the user can never reach, so it is removed rather than kept. */
  async removeByContainer(userId: string, containerId: string): Promise<void> {
    await this.db.query(
      `DELETE time_slice WHERE user = $uid AND containerId = $cid;`,
      { uid: userId, cid: containerId },
    );
  }

  /** Cascade when a slice's TARGET goes. The target lives in a discriminated
   *  union, so this matches the nested field directly — a rare, deletion-time
   *  read where a table scan of one user's slices is the right trade against a
   *  second denormalized column that every write would have to maintain. */
  async removeByTarget(userId: string, targetId: string): Promise<void> {
    await this.db.query(
      `DELETE time_slice WHERE user = $uid AND target.id = $tid;`,
      { uid: userId, tid: targetId },
    );
  }
}

// ── Project cadences: recurring work that never becomes a step ───────────────

/**
 * Cadences — the standing charge on capacity behind "the weekly changelog".
 * Deliberately not a step: an unbounded step poisons `capacityFill`'s
 * termination, `chainCompletePct`'s divisor, the CCPM buffer and CPM float
 * all at once.
 *
 * Rows carry BOTH `user` and `projectId`, like `project_step`: the first is
 * what account deletion purges by, the second is what the project's own
 * deletion cascades by. Dropping either one strands rows that no repair path
 * can reach.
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

  /** Cascade with the project. `project_step` has done this since it existed;
   *  the narrower bug this prevents (a cadence orphaned by its parent) was
   *  proven against the dev database and was unrecoverable afterwards. */
  async removeByProject(userId: string, projectId: string): Promise<void> {
    await this.db.query(
      `DELETE project_cadence WHERE user = $uid AND projectId = $pid;`,
      { uid: userId, pid: projectId },
    );
  }
}

// ── The ledger: what moved, and what it produced ─────────────────────────────

/**
 * Achievements — what a practice PRODUCED, not how long it ran. Written by the
 * user's own completion and attributed to them; `source` is stamped here and
 * never accepted from a caller, so nothing can claim a completion was theirs.
 *
 * Carries no effort figure by design (see the type). Do not add one: a stored
 * total is one `groupBy` away from ranking subjects by hours spent, which is
 * the standing scoreboard docs/WELLBEING_EVIDENCE.md §4.4 forbids.
 */
export class AchievementRepository extends BaseRepository {
  protected tableName = "achievement";

  async createFor(
    userId: string,
    achievement: Omit<Achievement, "id">,
  ): Promise<Achievement> {
    const created = await this.create({
      ...achievement,
      // The flat mirror the `achievement_user_subject` index reads.
      subjectId: achievement.subject.id,
      user: userId,
    });
    return Achievement.parse(created);
  }

  async get(userId: string, id: string): Promise<Achievement | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM achievement WHERE meta::id(id) = $tid AND user = $uid LIMIT 1;`,
      { tid: id, uid: userId },
    );
    const parsed = Achievement.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /** Only the wording and the note move — `subject` and `completedAt` are what
   *  happened, and correcting those is a delete plus a create (see the type). */
  async patch(
    userId: string,
    id: string,
    data: NullablePatch<Pick<Achievement, "title" | "note">>,
  ): Promise<Achievement | null> {
    await this.db.query(
      `UPDATE achievement MERGE $__data WHERE meta::id(id) = $tid AND user = $uid;`,
      { __data: data, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE achievement WHERE meta::id(id) = $tid AND user = $uid;`,
      { tid: id, uid: userId },
    );
  }

  /** Newest first — a ledger is read as "what have I made lately". */
  async listByUser(userId: string, limit = 200): Promise<Achievement[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM achievement WHERE user = $uid ORDER BY completedAt DESC LIMIT $lim;`,
      { uid: userId, lim: limit },
    );
    return (rows ?? [])
      .map((r) => Achievement.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async listBySubject(
    userId: string,
    subjectId: string,
    limit = 200,
  ): Promise<Achievement[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM achievement WHERE user = $uid AND subjectId = $sid ORDER BY completedAt DESC LIMIT $lim;`,
      { uid: userId, sid: subjectId, lim: limit },
    );
    return (rows ?? [])
      .map((r) => Achievement.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async removeBySubject(userId: string, subjectId: string): Promise<void> {
    await this.db.query(
      `DELETE achievement WHERE user = $uid AND subjectId = $sid;`,
      { uid: userId, sid: subjectId },
    );
  }

  /**
   * Move every achievement off one subject and onto another, rewriting the
   * nested object and its flat mirror together.
   *
   * This exists because an achievement is NOT derivative of its subject the way
   * a progress event is. A delta with no subject means nothing; a row carrying
   * `title`, `completedAt` and `note` reads perfectly on its own — it is the
   * record of what the person MADE (docs/GOALS.md: "what the practice
   * produced… user-authored"). So a routine edit like tidying a step off a
   * live project must re-home its deliverables onto the parent rather than
   * erase them. Deleting the parent itself is a different act — an explicit
   * erase, which {@link removeBySubject} serves.
   */
  async repointSubject(
    userId: string,
    fromSubjectId: string,
    to: { kind: string; id: string },
  ): Promise<void> {
    await this.db.query(
      `UPDATE achievement SET subject = $to, subjectId = $toId WHERE user = $uid AND subjectId = $sid;`,
      { uid: userId, sid: fromSubjectId, to, toId: to.id },
    );
  }
}

/**
 * Progress events — the one ledger behind `PursuitLogEntry` and
 * `ProjectLogEntry`, which were already the same shape. APPEND-ONLY: there is
 * no `patch`, because a correction is a negative delta, never an edit.
 *
 * This is the table most exposed to unbounded growth (it generalises
 * `Pursuit.log`, which was capped at 100, and inherits no cap), so every
 * per-subject read below is index-shaped — `user`, then `subjectId`, ordered by
 * `at`, exactly the columns `progress_event_user_subject` carries, in that
 * order.
 *
 * **Never sum `delta` across rows without converting**: `hours` and `minutes`
 * both live here and differ by 60. `sumProgressMinutes` in `@pendi/types` is
 * the only sanctioned way to add two of these together.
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

  /** One subject's history, newest first. `limit` is required in spirit: this
   *  table has no cap, so an unbounded read of a long-running practice is a
   *  memory hazard rather than a completeness win. */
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

  /** Everything the person recorded in a datetime window, newest first — the
   *  "what did this week hold" read, bounded by the window and the limit. */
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

  /** Cascade when the subject goes. The ledger outlives individual sessions,
   *  never the thing it was recorded against. */
  async removeBySubject(userId: string, subjectId: string): Promise<void> {
    await this.db.query(
      `DELETE progress_event WHERE user = $uid AND subjectId = $sid;`,
      { uid: userId, sid: subjectId },
    );
  }
}
