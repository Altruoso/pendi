import type {
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Tracker comparisons — one row per shared METRIC, one per MEMBER.
 * `docs/COMPARISONS.md` is the doc of record.
 *
 * Two rules this layer keeps. Ids are stored as plain id STRINGS, never record
 * links, so the purge's `WHERE user = $uid` and the index definitions read what
 * the repositories write. And **every member SELECT lists its columns
 * explicitly**, so a column added to {@link ComparisonMemberRow} and not to
 * those four lists is silently dropped on every read — which for `kind` turns
 * every watcher back into a participant. Add it in both places or in neither.
 */

/** The shared metric definition — normal surreal record id. */
export interface TrackerComparisonRow {
  id: string;
  /** User id of the CREATOR — never reassigned, and what account deletion
   *  purges by. **Not who may act**: that is the STEWARD, derived per read (see
   *  `docs/COMPARISONS.md` §"Who may act: stewardship, not authorship"). */
  owner: string;
  scope: ComparisonScope;
  /** The audience, read through `scope`: a circle id when `scope` is "circle",
   *  ABSENT for "friend", whose audience is exactly its member rows. */
  audienceId?: string;
  name: string;
  unit?: string;
  emoji?: string;
  /** The SHARED daily goal drawn as a goal line — never anybody's private
   *  `Tracker.target`. */
  target?: number;
  createdAt: string;
  updatedAt?: string;
}

/** One member — composite NATURAL id `[comparisonId, userId]`. */
export interface ComparisonMemberRow {
  comparison: string;
  user: string;
  /** The tracker THIS member bound. Absent until a participant picks one, and
   *  permanently absent for a watcher. */
  tracker?: string;
  status: ComparisonMemberStatus;
  role: ComparisonRole;
  /**
   * What this member does here — contribute a series, or read one.
   *
   * **ABSENT MEANS `participant`**, and nothing back-fills it. Use
   * `isComparisonParticipant` / `isComparisonWatcher` rather than comparing the
   * field: `kind === "participant"` is FALSE for a row written without one, and
   * a series or a band filtered that way silently loses the people it exists to
   * show.
   *
   * Not `role`, which is who may rename and delete the comparison.
   */
  kind?: ComparisonMemberKind;
  /** When they were invited, RE-STAMPED when they accept. */
  joinedAt: string;
}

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

  async listByAudienceId(audienceId: string): Promise<TrackerComparisonRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_comparison
         WHERE audienceId = $aid ORDER BY createdAt ASC;`,
      { aid: audienceId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as TrackerComparisonRow] : [];
    });
  }

  /**
   * Merge the shared metric's meta and hand back the fresh row.
   *
   * An absent key leaves the stored value alone; an explicit `null` CLEARS it,
   * by the MERGE-stores-a-null mechanism `cohesion.repository.ts` documents.
   */
  async patch(
    id: string,
    data: Partial<Pick<TrackerComparisonRow, "name" | "updatedAt">> & {
      [K in "unit" | "emoji" | "target"]?: TrackerComparisonRow[K] | null;
    },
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

  /** Cascade when the audience itself goes — today, a deleted circle. Callers
   *  must drop the membership rows too
   *  ({@link ComparisonMemberRepository.removeAllForComparison}). */
  async removeByAudienceId(audienceId: string): Promise<void> {
    await this.db.query(`DELETE tracker_comparison WHERE audienceId = $aid;`, {
      aid: audienceId,
    });
  }
}

export class ComparisonMemberRepository extends BaseRepository {
  protected tableName = "tracker_comparison_member";

  /** Invite or re-add — the row carries the `kind` it is being offered at, so
   *  what somebody was invited AS is settled before they ever open it. */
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
      `SELECT comparison, user, tracker, status, role, kind, joinedAt
         FROM type::record('tracker_comparison_member', [$cid, $uid]);`,
      { cid: comparisonId, uid: userId },
    );
    return (this.plain(rows?.[0]) as ComparisonMemberRow | null) ?? null;
  }

  async listByComparison(comparisonId: string): Promise<ComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, tracker, status, role, kind, joinedAt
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
      `SELECT comparison, user, tracker, status, role, kind, joinedAt
         FROM tracker_comparison_member WHERE user = $uid;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ComparisonMemberRow] : [];
    });
  }

  /**
   * Every comparison this user's tracker feeds.
   *
   * **Scoped by user as well as tracker** even though a tracker id belongs to
   * exactly one account: this runs on somebody else's write path, and a
   * membership row naming a tracker its user does not own would otherwise turn
   * one person's log into another's series.
   *
   * Both columns bound is what makes it one seek on
   * `tracker_comparison_member_user_tracker`; schema.ts carries the measurement
   * beside the DEFINE.
   */
  async listByTracker(
    userId: string,
    trackerId: string,
  ): Promise<ComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, tracker, status, role, kind, joinedAt
         FROM tracker_comparison_member WHERE tracker = $tid AND user = $uid;`,
      { tid: trackerId, uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ComparisonMemberRow] : [];
    });
  }

  /**
   * Point an EXISTING member's row at a different tracker of theirs, and make
   * them a PARTICIPANT in the same statement — binding IS the upgrade, so no
   * window exists in which a bound row still contributes nothing.
   *
   * Deliberately no inverse: `kind` only moves this way, and the exit for
   * somebody who is done is {@link remove}.
   */
  async bind(
    comparisonId: string,
    userId: string,
    trackerId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('tracker_comparison_member', [$cid, $uid])
         MERGE { tracker: $tid, kind: 'participant' };`,
      { cid: comparisonId, uid: userId, tid: trackerId },
    );
  }

  /**
   * Accept an invitation and bind a tracker in ONE statement — the way a
   * PARTICIPANT joins.
   *
   * Not sugar over `setStatus` + `bind`: those two writes can land apart, and a
   * failure between them permanently leaves a member who counts as accepted
   * while having no series.
   */
  async acceptWithTracker(
    comparisonId: string,
    userId: string,
    trackerId: string,
    joinedAt: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('tracker_comparison_member', [$cid, $uid])
         MERGE { tracker: $tid, kind: 'participant', status: 'accepted',
                 joinedAt: $at };`,
      { cid: comparisonId, uid: userId, tid: trackerId, at: joinedAt },
    );
  }

  /** Accept an invitation WITHOUT binding anything — the way a WATCHER joins.
   *  `kind` is deliberately untouched, so this can never silently downgrade a
   *  participant who reached it by mistake. */
  async acceptWithoutTracker(
    comparisonId: string,
    userId: string,
    joinedAt: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('tracker_comparison_member', [$cid, $uid])
         MERGE { status: 'accepted', joinedAt: $at };`,
      { cid: comparisonId, uid: userId, at: joinedAt },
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

  /** Decline, leave, or be removed — all one act on the row: there is no
   *  status for a member who has gone. */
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
