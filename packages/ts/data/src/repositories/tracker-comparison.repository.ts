import type {
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Tracker comparisons — a named metric two friends, or a circle, agree to watch
 * side by side, and one row per participant recording which of their OWN
 * trackers they bound to it.
 *
 * Three conventions hold across both repositories here:
 *
 * **1. A membership row is addressed by a composite NATURAL id
 * `[comparisonId, userId]`**, the way `circle_member` is. Joining twice is then
 * not a thing the schema can represent: the second write lands on the same
 * record. It also means every read of "am I in this" is a record fetch rather
 * than a filtered scan.
 *
 * **2. Ids are stored as plain id STRINGS, never record links.** `comparison`,
 * `user` and `tracker` all hold `meta::id(...)` values, matching
 * `circle_member.circle` and every other join column in this package — so the
 * purge's `WHERE user = $uid` predicates and the index definitions read the
 * same values the repositories write.
 *
 * **3. A member row NEVER holds anyone else's tracker id on the wire.** The
 * column exists because each participant chose a series of their own; the
 * per-viewer projection (`ComparisonMember`) only ever fills `trackerId` on the
 * viewer's own row, and exposes a plain `hasBound` boolean for everybody else.
 * That is a rule for whoever maps these rows outward — this layer stores what
 * it is given.
 *
 * **Deletion is by removal, not by a status.** Declining an invitation or
 * leaving deletes the membership row (see {@link ComparisonMemberRepository.remove}),
 * mirroring `friendship`: there is no `declined` state to read back, because a
 * record of who said no serves nobody.
 */

// ── Stored row shapes ────────────────────────────────────────────────────────

/** The shared metric definition — normal surreal record id. */
export interface TrackerComparisonRow {
  id: string;
  /** User id of the creator. The only account that may rename, retarget or
   *  delete it; also what account deletion purges by. */
  owner: string;
  scope: ComparisonScope;
  /** Set iff `scope` is "circle". A top-level scalar (not a nested object) so
   *  `tracker_comparison_circle` can index it. */
  circleId?: string;
  name: string;
  unit?: string;
  emoji?: string;
  /** The SHARED daily goal drawn as a goal line — never anybody's private
   *  `Tracker.target`. */
  target?: number;
  createdAt: string;
  updatedAt?: string;
}

/** One participant — composite NATURAL id `[comparisonId, userId]`. */
export interface ComparisonMemberRow {
  comparison: string;
  user: string;
  /** The tracker THIS member bound. Absent until they pick one, which is what
   *  the wire's `hasBound` reports. Indexed on its own: every tracker write
   *  asks "who is comparing this series" to decide who gets the live update. */
  tracker?: string;
  status: ComparisonMemberStatus;
  role: ComparisonRole;
  /** When they were invited, and re-stamped when they accept — the moment the
   *  row started meaning what it currently means. */
  joinedAt: string;
}

// ── The comparison itself ────────────────────────────────────────────────────

export class TrackerComparisonRepository extends BaseRepository {
  protected tableName = "tracker_comparison";

  async createRow(
    row: Omit<TrackerComparisonRow, "id">,
  ): Promise<TrackerComparisonRow> {
    const created = await this.create(row);
    return created as unknown as TrackerComparisonRow;
  }

  async byId(id: string): Promise<TrackerComparisonRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_comparison
         WHERE meta::id(id) = $cid LIMIT 1;`,
      { cid: id },
    );
    return (this.plain(rows?.[0]) as TrackerComparisonRow | null) ?? null;
  }

  /** The list read behind "my comparisons": the membership repository answers
   *  WHICH ids the user belongs to, and this turns them into rows in one
   *  round trip. */
  async byIds(ids: string[]): Promise<TrackerComparisonRow[]> {
    if (!ids.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_comparison
         WHERE meta::id(id) IN $ids ORDER BY createdAt ASC;`,
      { ids },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as TrackerComparisonRow] : [];
    });
  }

  async listByOwner(userId: string): Promise<TrackerComparisonRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_comparison
         WHERE owner = $uid ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as TrackerComparisonRow] : [];
    });
  }

  async listByCircle(circleId: string): Promise<TrackerComparisonRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_comparison
         WHERE circleId = $cid ORDER BY createdAt ASC;`,
      { cid: circleId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as TrackerComparisonRow] : [];
    });
  }

  /** Merge the owner-editable meta and hand back the fresh row. MERGE cannot
   *  remove a key, so this can change `unit`/`emoji`/`target` but not clear
   *  them — an absent key means "leave it alone", exactly as the wire's
   *  `UpdateComparisonRequest` says. */
  async patch(
    id: string,
    data: Partial<
      Pick<
        TrackerComparisonRow,
        "name" | "unit" | "emoji" | "target" | "updatedAt"
      >
    >,
  ): Promise<TrackerComparisonRow | null> {
    await this.db.query(
      `UPDATE tracker_comparison MERGE $__data WHERE meta::id(id) = $cid;`,
      { __data: data, cid: id },
    );
    return this.byId(id);
  }

  async remove(id: string): Promise<void> {
    await this.db.query(
      `DELETE tracker_comparison WHERE meta::id(id) = $cid;`,
      { cid: id },
    );
  }

  /** Cascade when a circle goes. A circle-scoped comparison outlives its circle
   *  as a group nobody is in any more, so it is removed with it — the same call
   *  account deletion makes in SQL (see purge.ts). Callers must drop the
   *  membership rows too ({@link ComparisonMemberRepository.removeAllForComparison}). */
  async removeByCircle(circleId: string): Promise<void> {
    await this.db.query(`DELETE tracker_comparison WHERE circleId = $cid;`, {
      cid: circleId,
    });
  }
}

// ── Membership (composite id [comparisonId, userId]) ─────────────────────────

export class ComparisonMemberRepository extends BaseRepository {
  protected tableName = "tracker_comparison_member";

  /** Invite or re-add. UPSERT on the natural id, so a second invitation to the
   *  same person overwrites rather than duplicating. */
  async add(row: ComparisonMemberRow): Promise<void> {
    await this.db.query(
      `UPSERT type::record('tracker_comparison_member', [$cid, $uid]) CONTENT $data;`,
      { cid: row.comparison, uid: row.user, data: row },
    );
  }

  async get(
    comparisonId: string,
    userId: string,
  ): Promise<ComparisonMemberRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, tracker, status, role, joinedAt
         FROM type::record('tracker_comparison_member', [$cid, $uid]);`,
      { cid: comparisonId, uid: userId },
    );
    return (this.plain(rows?.[0]) as ComparisonMemberRow | null) ?? null;
  }

  async listByComparison(comparisonId: string): Promise<ComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, tracker, status, role, joinedAt
         FROM tracker_comparison_member WHERE comparison = $cid;`,
      { cid: comparisonId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ComparisonMemberRow] : [];
    });
  }

  async listByUser(userId: string): Promise<ComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, tracker, status, role, joinedAt
         FROM tracker_comparison_member WHERE user = $uid;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ComparisonMemberRow] : [];
    });
  }

  /**
   * Every comparison this user's tracker feeds — the read behind "who needs a
   * live update now that a log landed".
   *
   * Scoped by user as well as tracker even though a tracker id already belongs
   * to exactly one account: this runs on someone else's write path, and a
   * membership row that somehow named a tracker its user does not own would
   * otherwise turn one person's log into another person's series. The
   * `tracker_comparison_member_tracker` index carries the read (it sorts before
   * the `_user` one, which is how the planner picks it).
   */
  async listByTracker(
    userId: string,
    trackerId: string,
  ): Promise<ComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, tracker, status, role, joinedAt
         FROM tracker_comparison_member WHERE tracker = $tid AND user = $uid;`,
      { tid: trackerId, uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ComparisonMemberRow] : [];
    });
  }

  /** Point an EXISTING member's row at a different tracker of theirs. */
  async bind(
    comparisonId: string,
    userId: string,
    trackerId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('tracker_comparison_member', [$cid, $uid])
         MERGE { tracker: $tid };`,
      { cid: comparisonId, uid: userId, tid: trackerId },
    );
  }

  /**
   * Accept an invitation and bind a tracker in ONE statement.
   *
   * Not sugar over `setStatus` + `bind`: those two writes can land apart, and
   * the state between them is a member who counts as accepted while having no
   * series — which every reader has to special-case, and which a failure
   * between the two calls would make permanent.
   */
  async acceptWithTracker(
    comparisonId: string,
    userId: string,
    trackerId: string,
    joinedAt: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('tracker_comparison_member', [$cid, $uid])
         MERGE { tracker: $tid, status: 'accepted', joinedAt: $at };`,
      { cid: comparisonId, uid: userId, tid: trackerId, at: joinedAt },
    );
  }

  async setStatus(
    comparisonId: string,
    userId: string,
    status: ComparisonMemberStatus,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('tracker_comparison_member', [$cid, $uid])
         MERGE { status: $status };`,
      { cid: comparisonId, uid: userId, status },
    );
  }

  /** Decline, leave, or be removed — all one act on the row, because none of
   *  them leaves anything worth keeping behind. */
  async remove(comparisonId: string, userId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('tracker_comparison_member', [$cid, $uid]);`,
      { cid: comparisonId, uid: userId },
    );
  }

  /** Cascade when the comparison itself goes. */
  async removeAllForComparison(comparisonId: string): Promise<void> {
    await this.db.query(
      `DELETE tracker_comparison_member WHERE comparison = $cid;`,
      { cid: comparisonId },
    );
  }
}
