import type {
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Tracker comparisons — a named metric two friends, or a circle, agree to watch
 * side by side, and one row per MEMBER: participants recording which of their
 * OWN trackers they bound to it, and watchers, who bind nothing and are there
 * to read.
 *
 * Four conventions hold across both repositories here:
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
 * **4. Every member SELECT lists its columns explicitly**, so a column added to
 * {@link ComparisonMemberRow} and not to those four lists is silently dropped
 * on every read — which for `kind` would turn every watcher back into a
 * participant with nothing to show for it. Add the column in both places or in
 * neither.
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
  /**
   * User id of the CREATOR. Historical, never reassigned, and what account
   * deletion purges by.
   *
   * **Not who may rename, retarget or delete it.** That is the current STEWARD,
   * derived per read — normally the creator, but once they stop being a live
   * member it falls to the earliest-joined live accepted member (`stewardOf` in
   * the API, and `ComparisonRole` in `@pendi/types`, which publish the rule).
   * This column is not the answer to "who may act", in either direction: a
   * creator who left the circle no longer may, and an heir who never created it
   * does.
   */
  owner: string;
  scope: ComparisonScope;
  /** The audience, read through `scope`: a circle id when `scope` is "circle",
   *  absent for "friend" (whose audience is exactly its member rows). ONE
   *  column for every kind, so a new audience is a new scope value rather than
   *  a new column, an index and a purge clause. A top-level scalar (not a
   *  nested object) so `tracker_comparison_audience` can index it. */
  audienceId?: string;
  name: string;
  unit?: string;
  emoji?: string;
  /** The SHARED daily goal drawn as a goal line — never anybody's private
   *  `Tracker.target`, and not `audienceId` above, which is who the comparison
   *  is with. */
  target?: number;
  createdAt: string;
  updatedAt?: string;
}

/** One member — composite NATURAL id `[comparisonId, userId]`. */
export interface ComparisonMemberRow {
  comparison: string;
  user: string;
  /** The tracker THIS member bound. Absent until a participant picks one — and
   *  permanently absent for a watcher, who has nothing to bind — which is what
   *  the wire's `hasBound` reports. Indexed on its own: every tracker write
   *  asks "who is comparing this series" to decide who gets the live update. */
  tracker?: string;
  status: ComparisonMemberStatus;
  role: ComparisonRole;
  /**
   * What this member does here — contribute a series, or read one. The rule
   * lives on `ComparisonMemberKind` in `@pendi/types`.
   *
   * **ABSENT MEANS `participant`.** Every row written before watchers existed
   * has no such column and every one of them is a participant, so nothing
   * back-fills it and nothing may read a missing value as anything else. Use
   * `isComparisonParticipant` / `isComparisonWatcher` rather than comparing the
   * field yourself: `kind === "participant"` is FALSE for every legacy row, and
   * a series or a band filtered that way silently loses the people it exists to
   * show, with nothing for a type checker to catch.
   *
   * A watcher never has a `tracker`, and a row that has one is always a
   * participant — {@link ComparisonMemberRepository.bind} and
   * {@link ComparisonMemberRepository.acceptWithTracker} each write both columns
   * in one statement, so the pair cannot drift.
   *
   * NOT the same axis as `role`: `role` is who may rename and delete the
   * comparison, `kind` is who is in its numbers, and neither implies the other.
   */
  kind?: ComparisonMemberKind;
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

  /** Every comparison scoped to one audience — a circle id today, whatever the
   *  next `scope` value keys off tomorrow. Named for the COLUMN, because
   *  `listByCircle` would be the per-kind naming the audience rule exists to
   *  keep out of this layer. */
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
   * Not "owner-editable": who may call this is the current STEWARD, which is
   * derived per read and is not always the `owner` column (see
   * `ComparisonRole`). This layer enforces neither — the service decides who may
   * reach it, and does so from the same derivation every viewer computes.
   *
   * An absent key leaves the stored value alone; an explicit `null` CLEARS it,
   * which is what `UpdateComparisonRequest`'s nullable fields map onto. The
   * mechanism is the one `cohesion.repository.ts` documents: MERGE cannot
   * remove a key, but it can store a null, and `plain()` strips nulls on read —
   * so a nulled field comes back absent. `name` is not nullable, because a
   * comparison with no name is not a comparison.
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

  /** Cascade when the audience itself goes — today, a deleted circle. A
   *  circle-scoped comparison outlives its circle as a group nobody is in any
   *  more, so it is removed with it, which is the same call account deletion
   *  makes in SQL (see purge.ts). Callers must drop the membership rows too
   *  ({@link ComparisonMemberRepository.removeAllForComparison}). */
  async removeByAudienceId(audienceId: string): Promise<void> {
    await this.db.query(`DELETE tracker_comparison WHERE audienceId = $aid;`, {
      aid: audienceId,
    });
  }
}

// ── Membership (composite id [comparisonId, userId]) ─────────────────────────

export class ComparisonMemberRepository extends BaseRepository {
  protected tableName = "tracker_comparison_member";

  /** Invite or re-add. UPSERT on the natural id, so a second invitation to the
   *  same person overwrites rather than duplicating. The row carries the `kind`
   *  it is being offered at, so what somebody was invited AS is settled here
   *  and answered before they ever open it. */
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
   * Every comparison this user's tracker feeds — the read behind "who needs a
   * live update now that a log landed".
   *
   * Scoped by user as well as tracker even though a tracker id already belongs
   * to exactly one account: this runs on someone else's write path, and a
   * membership row that somehow named a tracker its user does not own would
   * otherwise turn one person's log into another person's series.
   *
   * **This read is NOT served by `tracker_comparison_member_tracker`, despite
   * what this comment used to say.** The claim was that the narrow index "sorts
   * before the `_user` one, which is how the planner picks it"; that is
   * backwards. Verified on the pinned 3.1.3: where several indexes cover a
   * predicate column the planner takes the alphabetically LAST, so `_tracker`
   * sorting before `_user` means it is never chosen, and this plans as a scan of
   * the user index plus a filter — the same failure the rename block in
   * schema.ts records for `pursuit`/`time_slice`.
   *
   * The fix is a single composite named to sort AFTER `_user`, and it is
   * deliberately not made here: renaming a shipped index is a behaviour change
   * that belongs in its own commit, with its own reindex. See #207, which
   * carries the controls and the exact fix.
   * `media_comparison_member_user_media` is the corrected shape; follow that
   * one rather than copying the pair below.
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
   * Point an EXISTING member's row at a different tracker of theirs — and make
   * them a PARTICIPANT if they were only watching.
   *
   * One statement, both columns, because binding IS the upgrade: there is no
   * moment where somebody has a tracker bound and is still contributing
   * nothing, and no separate promotion call for a caller to forget. A
   * participant rebinding writes the same kind they already had, so the second
   * column costs them nothing.
   *
   * There is deliberately no inverse. A participant does not quietly stop
   * contributing while carrying on watching — see `ComparisonMemberKind` in
   * `@pendi/types` — so `kind` only ever moves in this direction, and the exit
   * for somebody who is done is {@link remove}.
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
   * PARTICIPANT joins, and equally the way a watcher who chose to contribute
   * does.
   *
   * Not sugar over `setStatus` + `bind`: those two writes can land apart, and
   * the state between them is a member who counts as accepted while having no
   * series — which every reader has to special-case, and which a failure
   * between the two calls would make permanent. `kind` rides along for the same
   * reason it does in {@link bind}: an accepted row with a tracker on it is a
   * participant's row, and no window exists in which it says otherwise.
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

  /**
   * Accept an invitation WITHOUT binding anything — the way a WATCHER joins.
   *
   * `kind` is deliberately untouched. It was settled when the invitation was
   * written, and this call is the person saying yes to that arrangement rather
   * than choosing a different one; leaving the column alone also means this can
   * never silently downgrade a participant who reached it by mistake. The
   * service refuses that case before it gets here.
   *
   * `joinedAt` is re-stamped exactly as {@link acceptWithTracker} does, so a
   * watcher's row ages from the moment they accepted like everybody else's —
   * member ordering and the stewardship heir both read it.
   */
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
