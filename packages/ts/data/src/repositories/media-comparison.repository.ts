import type {
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
  MediaKind,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Watching a title together — one row per shared TITLE, one per MEMBER.
 * `docs/WATCHING-TOGETHER.md` §"Storage" is the doc of record for the tables,
 * their indexes and the purge ordering.
 *
 * Two rules this layer keeps. Ids are stored as plain id STRINGS, never record
 * links, so the purge's `WHERE user = $uid` and the index definitions read what
 * the repositories write. And **every member SELECT lists its columns
 * explicitly**, so a column added to {@link MediaComparisonMemberRow} and not to
 * those four lists is silently dropped on every read — which for `kind` turns
 * every watcher back into a participant. Add it in both places or in neither.
 */

/** The shared title — normal surreal record id. */
export interface MediaComparisonRow {
  id: string;
  /** User id of the CREATOR — never reassigned, and what account deletion
   *  purges by. **Not who may act**: that is the STEWARD, derived per read (see
   *  `docs/COMPARISONS.md` §"Who may act: stewardship, not authorship"). */
  owner: string;
  scope: ComparisonScope;
  /** The audience, read through `scope`: a circle id when `scope` is "circle",
   *  ABSENT for "friend", whose audience is exactly its member rows. */
  audienceId?: string;
  /** The MEDIUM of the title — anime, book, game… Not
   *  {@link MediaComparisonMemberRow.kind}, which is participant-or-watcher. */
  mediaKind: MediaKind;
  /** The title's identity, copied flat off the creator's tracked row. Neither
   *  half identifies anything alone: ids collide freely across catalogs. */
  provider: string;
  externalId: string;
  /** Display SNAPSHOT, not identity: two members' own rows can disagree about
   *  the wording, so this is the one answer everybody reads. */
  title: string;
  /**
   * Shared cover art. Absent means clients fall back to the viewer's own row.
   *
   * **Provider art ONLY: snapshot the stored `tracked_media.imageUrl` column,
   * never a resolved wire row.** A member's custom cover is a `library_item`
   * they own, resolved into `imageUrl` at the WIRE layer, so snapshotting that
   * publishes one person's private asset to the whole comparison.
   */
  imageUrl?: string;
  url?: string;
  createdAt: string;
  updatedAt?: string;
}

/** One member — composite NATURAL id `[comparisonId, userId]`. */
export interface MediaComparisonMemberRow {
  comparison: string;
  user: string;
  /** The `tracked_media` row THIS member bound — their own copy of the title.
   *  Absent until a participant binds one, and permanently absent for a
   *  watcher. */
  media?: string;
  status: ComparisonMemberStatus;
  role: ComparisonRole;
  /**
   * What this member does here — show their progress, or read others'.
   *
   * **ABSENT MEANS `participant`**, and nothing back-fills it. Use
   * `isComparisonParticipant` / `isComparisonWatcher` rather than comparing the
   * field: `kind === "participant"` is FALSE for a row written without one, and
   * a progress list filtered that way silently loses the people it exists to
   * show.
   */
  kind?: ComparisonMemberKind;
  /** When they were invited, RE-STAMPED when they accept. */
  joinedAt: string;
}

export class MediaComparisonRepository extends BaseRepository {
  protected tableName = "media_comparison";

  async createRow(
    row: Omit<MediaComparisonRow, "id">,
  ): Promise<MediaComparisonRow> {
    const created = await this.create(row);
    return created as unknown as MediaComparisonRow;
  }

  async byId(id: string): Promise<MediaComparisonRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM media_comparison
         WHERE meta::id(id) = $cid LIMIT 1;`,
      { cid: id },
    );
    return (this.plain(rows?.[0]) as MediaComparisonRow | null) ?? null;
  }

  async byIds(ids: string[]): Promise<MediaComparisonRow[]> {
    if (!ids.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM media_comparison
         WHERE meta::id(id) IN $ids ORDER BY createdAt ASC;`,
      { ids },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonRow] : [];
    });
  }

  async listByOwner(userId: string): Promise<MediaComparisonRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM media_comparison
         WHERE owner = $uid ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonRow] : [];
    });
  }

  async listByAudienceId(audienceId: string): Promise<MediaComparisonRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM media_comparison
         WHERE audienceId = $aid ORDER BY createdAt ASC;`,
      { aid: audienceId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonRow] : [];
    });
  }

  /**
   * Every comparison about ONE title, whoever started it.
   *
   * **Not a permission check.** It returns rows across the whole deployment, so
   * a caller must intersect it with the viewer's own membership before showing
   * anything.
   */
  async listByTitle(
    provider: string,
    externalId: string,
  ): Promise<MediaComparisonRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM media_comparison
         WHERE provider = $provider AND externalId = $eid
         ORDER BY createdAt ASC;`,
      { provider, eid: externalId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonRow] : [];
    });
  }

  /**
   * Refresh the shared display and hand back the fresh row.
   *
   * **`mediaKind`, `provider` and `externalId` are excluded permanently**: a
   * different title is a different comparison, and repointing this one would
   * retarget every member's consent at something they never agreed to watch.
   *
   * An absent key leaves the stored value alone; an explicit `null` CLEARS it,
   * by the MERGE-stores-a-null mechanism `cohesion.repository.ts` documents.
   */
  async patch(
    id: string,
    data: Partial<Pick<MediaComparisonRow, "title" | "updatedAt">> & {
      imageUrl?: string | null;
    },
  ): Promise<MediaComparisonRow | null> {
    await this.db.query(
      `UPDATE media_comparison MERGE $__data WHERE meta::id(id) = $cid;`,
      { __data: data, cid: id },
    );
    return this.byId(id);
  }

  async remove(id: string): Promise<void> {
    await this.db.query(`DELETE media_comparison WHERE meta::id(id) = $cid;`, {
      cid: id,
    });
  }

  /** Cascade when the audience itself goes — today, a deleted circle. Callers
   *  must drop the membership rows too
   *  ({@link MediaComparisonMemberRepository.removeAllForComparison}). */
  async removeByAudienceId(audienceId: string): Promise<void> {
    await this.db.query(`DELETE media_comparison WHERE audienceId = $aid;`, {
      aid: audienceId,
    });
  }
}

export class MediaComparisonMemberRepository extends BaseRepository {
  protected tableName = "media_comparison_member";

  /** Invite or re-add — the row carries the `kind` it is being offered at, so
   *  what somebody was invited AS is settled before they ever open it. */
  async add(row: MediaComparisonMemberRow): Promise<void> {
    await this.db.query(
      `UPSERT type::record('media_comparison_member', [$cid, $uid]) CONTENT $data;`,
      { cid: row.comparison, uid: row.user, data: row },
    );
  }

  async get(
    comparisonId: string,
    userId: string,
  ): Promise<MediaComparisonMemberRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, media, status, role, kind, joinedAt
         FROM type::record('media_comparison_member', [$cid, $uid]);`,
      { cid: comparisonId, uid: userId },
    );
    return (this.plain(rows?.[0]) as MediaComparisonMemberRow | null) ?? null;
  }

  async listByComparison(
    comparisonId: string,
  ): Promise<MediaComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, media, status, role, kind, joinedAt
         FROM media_comparison_member WHERE comparison = $cid;`,
      { cid: comparisonId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonMemberRow] : [];
    });
  }

  async listByUser(userId: string): Promise<MediaComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, media, status, role, kind, joinedAt
         FROM media_comparison_member WHERE user = $uid;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonMemberRow] : [];
    });
  }

  /**
   * Every comparison this user's copy of a title feeds.
   *
   * **Scoped by user as well as media** even though a `tracked_media` id
   * belongs to exactly one account: this runs on somebody else's write path,
   * and a membership row naming a media row its user does not own would
   * otherwise turn one person's progress into another's.
   *
   * Predicate order is cosmetic. Verified on the pinned 3.1.3, both orders
   * normalise to the same `IndexScan access ['<user>','<media>']` — the planner
   * does not read source order, whatever the index it picks is called.
   */
  async listByMedia(
    userId: string,
    mediaId: string,
  ): Promise<MediaComparisonMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT comparison, user, media, status, role, kind, joinedAt
         FROM media_comparison_member WHERE user = $uid AND media = $mid;`,
      { mid: mediaId, uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MediaComparisonMemberRow] : [];
    });
  }

  /**
   * Point an EXISTING member's row at their own copy of the title, and make
   * them a PARTICIPANT in the same statement — binding IS the upgrade, so no
   * window exists in which a bound row still shows nothing.
   *
   * Deliberately no inverse: `kind` only moves this way, and the exit for
   * somebody who is done is {@link remove}. Re-binding is a repair rather than
   * a preference change, because untracking a title and adding it back mints a
   * NEW `tracked_media` id (`docs/WATCHING-TOGETHER.md` §"Then why keep the
   * binding at all?").
   */
  async bind(
    comparisonId: string,
    userId: string,
    mediaId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('media_comparison_member', [$cid, $uid])
         MERGE { media: $mid, kind: 'participant' };`,
      { cid: comparisonId, uid: userId, mid: mediaId },
    );
  }

  /**
   * Accept an invitation and bind a copy in ONE statement — the way a
   * PARTICIPANT joins.
   *
   * Not sugar over `setStatus` + `bind`: those two writes can land apart, and a
   * failure between them permanently leaves a member who counts as accepted
   * while showing no progress.
   */
  async acceptWithMedia(
    comparisonId: string,
    userId: string,
    mediaId: string,
    joinedAt: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('media_comparison_member', [$cid, $uid])
         MERGE { media: $mid, kind: 'participant', status: 'accepted',
                 joinedAt: $at };`,
      { cid: comparisonId, uid: userId, mid: mediaId, at: joinedAt },
    );
  }

  /** Accept an invitation WITHOUT binding anything — the way a WATCHER joins.
   *  `kind` is deliberately untouched, so this can never silently downgrade a
   *  participant who reached it by mistake. */
  async acceptWithoutMedia(
    comparisonId: string,
    userId: string,
    joinedAt: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('media_comparison_member', [$cid, $uid])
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
      `UPDATE type::record('media_comparison_member', [$cid, $uid])
         MERGE { status: $status };`,
      { cid: comparisonId, uid: userId, status },
    );
  }

  /** Decline, leave, or be removed — all one act on the row: there is no
   *  status for a member who has gone. */
  async remove(comparisonId: string, userId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('media_comparison_member', [$cid, $uid]);`,
      { cid: comparisonId, uid: userId },
    );
  }

  /** Cascade when the comparison itself goes. */
  async removeAllForComparison(comparisonId: string): Promise<void> {
    await this.db.query(
      `DELETE media_comparison_member WHERE comparison = $cid;`,
      { cid: comparisonId },
    );
  }
}
