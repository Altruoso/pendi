import type {
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
  MediaKind,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * Watching a title together — one row for the TITLE two friends, or a circle,
 * agreed to follow side by side, and one row per MEMBER: participants recording
 * which of their OWN `tracked_media` rows is bound to it, and watchers, who bind
 * nothing and are there to read.
 *
 * **This is the tracker comparison's storage shape over a different subject, and
 * the four conventions there hold here unchanged:**
 *
 * **1. A membership row is addressed by a composite NATURAL id
 * `[comparisonId, userId]`**, the way `circle_member` is. Joining twice is then
 * not a thing the schema can represent: the second write lands on the same
 * record.
 *
 * **2. Ids are stored as plain id STRINGS, never record links.** `comparison`,
 * `user` and `media` all hold `meta::id(...)` values, matching
 * `circle_member.circle` and every other join column in this package — so the
 * purge's `WHERE user = $uid` predicates and the index definitions read the same
 * values the repositories write.
 *
 * **3. A member row NEVER holds anyone else's media id on the wire.** The column
 * exists because each participant named their own copy; the per-viewer
 * projection (`MediaComparisonMember`) only ever fills `mediaId` on the viewer's
 * own row, and exposes a plain `hasBound` boolean for everybody else. That is a
 * rule for whoever maps these rows outward — this layer stores what it is given.
 *
 * **4. Every member SELECT lists its columns explicitly**, so a column added to
 * {@link MediaComparisonMemberRow} and not to those four lists is silently
 * dropped on every read — which for `kind` would turn every watcher back into a
 * participant with nothing to show for it. Add the column in both places or in
 * neither.
 *
 * **Deletion is by removal, not by a status.** Declining an invitation or
 * leaving deletes the membership row (see
 * {@link MediaComparisonMemberRepository.remove}), mirroring `friendship`.
 *
 * The one thing that is genuinely NOT the tracker comparison's shape is where
 * the subject lives. Two members' trackers are unrelated records that merely
 * share a name, so a tracker comparison stores only a name; here
 * `tracked_media_unique` makes each person's row for a title unique, so the
 * TITLE identity (`provider`, `externalId`) sits on the parent row and a
 * member's `media` column is a pointer into their own library rather than a
 * choice of what is being compared.
 */

// ── Stored row shapes ────────────────────────────────────────────────────────

/** The shared title — normal surreal record id. */
export interface MediaComparisonRow {
  id: string;
  /**
   * User id of the CREATOR. Historical, never reassigned, and what account
   * deletion purges by.
   *
   * **Not who may edit or delete it.** That is the current STEWARD, derived per
   * read — normally the creator, but once they stop being a live member it falls
   * to the earliest-joined live accepted member. This column is not the answer
   * to "who may act", in either direction.
   */
  owner: string;
  scope: ComparisonScope;
  /** The audience, read through `scope`: a circle id when `scope` is "circle",
   *  absent for "friend" (whose audience is exactly its member rows). ONE column
   *  for every kind, so a new audience is a new scope value rather than a new
   *  column, an index and a purge clause. A top-level scalar (not a nested
   *  object) so `media_comparison_audience` can index it. */
  audienceId?: string;
  /** The MEDIUM of the title — anime, book, game… Named `mediaKind` and not
   *  `kind` because {@link MediaComparisonMemberRow.kind} is participant-or-
   *  watcher, and one word meaning two things across the two tables of one
   *  feature is how a join that spreads both rows silently reclassifies
   *  somebody. `@pendi/types` publishes the same spelling for the same reason. */
  mediaKind: MediaKind;
  /**
   * The title's identity, copied flat off the creator's tracked row —
   * `provider` names the catalog, `externalId` the entry in it, and NEITHER
   * identifies anything alone. Two top-level scalars rather than a nested
   * object, because `media_comparison_title` indexes them as a composite and
   * SurrealDB will not use one whose second column is a nested path.
   */
  provider: string;
  externalId: string;
  /** Display SNAPSHOT taken at creation, not identity: two members' rows can
   *  disagree about a title's wording, so the comparison carries the one answer
   *  everybody reads. Refreshable by the steward. */
  title: string;
  /**
   * Shared cover art, snapshotted the same way. Absent means clients fall back
   * to the viewer's own row.
   *
   * **Provider art ONLY.** A member's custom cover is a `library_item` they own,
   * linked through `tracked_media.coverItemId` and resolved into `imageUrl` at
   * the WIRE layer — so a caller that snapshots a resolved wire row here
   * publishes one person's private library asset to the whole comparison.
   * Snapshot the stored `tracked_media.imageUrl` column.
   */
  imageUrl?: string;
  /** The catalog page, snapshotted the same way — the door for a member who was
   *  invited and does not track this yet. */
  url?: string;
  createdAt: string;
  updatedAt?: string;
}

/** One member — composite NATURAL id `[comparisonId, userId]`. */
export interface MediaComparisonMemberRow {
  comparison: string;
  user: string;
  /** The `tracked_media` row THIS member bound — their own copy of the title.
   *  Absent until a participant binds one, and permanently absent for a watcher,
   *  which is what the wire's `hasBound` reports. Indexed on its own: every
   *  marked episode asks "who is watching this with me" to decide who gets the
   *  live update. */
  media?: string;
  status: ComparisonMemberStatus;
  role: ComparisonRole;
  /**
   * What this member does here — show their progress, or read others'. The rule
   * lives on `ComparisonMemberKind` in `@pendi/types`, and it is the SAME enum
   * the tracker comparison uses rather than a media-shaped copy of it.
   *
   * **ABSENT MEANS `participant`.** Nothing back-fills it and nothing may read a
   * missing value as anything else. Use `isComparisonParticipant` /
   * `isComparisonWatcher` rather than comparing the field yourself:
   * `kind === "participant"` is FALSE for a row written without one, and a
   * progress list filtered that way silently loses the people it exists to show,
   * with nothing for a type checker to catch.
   *
   * A watcher never has a `media`, and a row that has one is always a
   * participant — {@link MediaComparisonMemberRepository.bind} and
   * {@link MediaComparisonMemberRepository.acceptWithMedia} each write both
   * columns in one statement, so the pair cannot drift.
   *
   * NOT the same axis as `role`: `role` is who may edit and delete the
   * comparison, `kind` is whose progress is in it, and neither implies the
   * other. Nor the same field as {@link MediaComparisonRow.mediaKind}, which is
   * what the title IS.
   */
  kind?: ComparisonMemberKind;
  /** When they were invited, and re-stamped when they accept — the moment the
   *  row started meaning what it currently means. */
  joinedAt: string;
}

// ── The comparison itself ────────────────────────────────────────────────────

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

  /** The list read behind "titles I am watching with someone": the membership
   *  repository answers WHICH ids the user belongs to, and this turns them into
   *  rows in one round trip. */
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

  /** Every comparison scoped to one audience — a circle id today, whatever the
   *  next `scope` value keys off tomorrow. Named for the COLUMN, because
   *  `listByCircle` would be the per-kind naming the audience rule exists to
   *  keep out of this layer. */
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
   * Every comparison about ONE title, whoever started it — the read with no
   * tracker analogue, and the one `media_comparison_title` exists for.
   *
   * It is how a service answers "do these two already have one for this" before
   * writing a duplicate, and it is deliberately NOT a permission check: it
   * returns rows across the whole deployment, so a caller must intersect it with
   * the viewer's own membership before showing anything. There is no UNIQUE
   * constraint standing behind it either — a friend-scope comparison stores no
   * `audienceId` at all (its audience is its member rows), so the pair that
   * would have to be unique is not on this table to constrain.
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
   * Not "owner-editable": who may call this is the current STEWARD, derived per
   * read and not always the `owner` column. This layer enforces neither — the
   * service decides who may reach it.
   *
   * **The title's IDENTITY is not patchable, and its absence here is the
   * point.** `mediaKind`, `provider` and `externalId` are excluded permanently:
   * a different title is a different comparison, and repointing this one would
   * retarget every member's consent at something they never agreed to watch.
   *
   * An absent key leaves the stored value alone; an explicit `null` CLEARS it,
   * which is what `UpdateMediaComparisonRequest`'s nullable field maps onto. The
   * mechanism is the one `cohesion.repository.ts` documents: MERGE cannot remove
   * a key, but it can store a null, and `plain()` strips nulls on read — so a
   * nulled field comes back absent. `title` is not nullable, because a
   * comparison with no title is not a comparison.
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

  /** Cascade when the audience itself goes — today, a deleted circle. A
   *  circle-scoped comparison outlives its circle as a group nobody is in any
   *  more, so it is removed with it, which is the same call account deletion
   *  makes in SQL (see purge.ts). Callers must drop the membership rows too
   *  ({@link MediaComparisonMemberRepository.removeAllForComparison}). */
  async removeByAudienceId(audienceId: string): Promise<void> {
    await this.db.query(`DELETE media_comparison WHERE audienceId = $aid;`, {
      aid: audienceId,
    });
  }
}

// ── Membership (composite id [comparisonId, userId]) ─────────────────────────

export class MediaComparisonMemberRepository extends BaseRepository {
  protected tableName = "media_comparison_member";

  /** Invite or re-add. UPSERT on the natural id, so a second invitation to the
   *  same person overwrites rather than duplicating. The row carries the `kind`
   *  it is being offered at, so what somebody was invited AS is settled here and
   *  answered before they ever open it. */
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
   * Every comparison this user's copy of a title feeds — the read behind "who
   * needs a live update now that an episode was marked".
   *
   * Scoped by user as well as media even though a `tracked_media` id already
   * belongs to exactly one account: this runs on someone else's write path, and
   * a membership row that somehow named a media row its user does not own would
   * otherwise turn one person's progress into another person's.
   *
   * `media_comparison_member_user_media` carries the read, as a full two-column
   * seek.
   *
   * What DOES decide that is the index's NAME: on the pinned 3.1.3 the planner
   * breaks a tie between covering indexes by taking the alphabetically LAST, so
   * a narrow `_media` sorting before `_user` would never be chosen and this read
   * would degrade to a scan of every row the user has plus a filter. schema.ts
   * argues it where the index is defined.
   *
   * **The predicate is written `user` first purely to read in the same order as
   * the index it uses. It is NOT a performance requirement** — verified on the
   * pinned engine, both orders normalise to the identical plan
   * (`IndexScan access ['<user>','<media>']`, no filter), with literals and with
   * bound params alike. The planner does not read source order. Stated flatly
   * because the opposite claim stood here for one commit, and a false planner
   * rule in a foundation is how three tracks inherit a cargo cult.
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
   * Point an EXISTING member's row at their own copy of the title — and make
   * them a PARTICIPANT if they were only watching.
   *
   * One statement, both columns, because binding IS the upgrade: there is no
   * moment where somebody has a copy bound and is still showing nothing, and no
   * separate promotion call for a caller to forget. A participant re-binding
   * writes the same kind they already had, so the second column costs them
   * nothing.
   *
   * Re-binding is a real repair rather than a preference change, and this is
   * where the media comparison differs from the tracker one: untracking a title
   * and adding it back mints a NEW `tracked_media` id, so an otherwise untouched
   * membership row can end up pointing at a row that is gone.
   *
   * There is deliberately no inverse. A participant does not quietly stop
   * showing their progress while carrying on reading everyone else's — see
   * `ComparisonMemberKind` in `@pendi/types` — so `kind` only ever moves in this
   * direction, and the exit for somebody who is done is {@link remove}.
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
   * PARTICIPANT joins, and equally the way a watcher who chose to contribute
   * does.
   *
   * Not sugar over `setStatus` + `bind`: those two writes can land apart, and
   * the state between them is a member who counts as accepted while showing no
   * progress — which every reader has to special-case, and which a failure
   * between the two calls would make permanent. `kind` rides along for the same
   * reason it does in {@link bind}: an accepted row with a media id on it is a
   * participant's row, and no window exists in which it says otherwise.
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

  /**
   * Accept an invitation WITHOUT binding anything — the way a WATCHER joins.
   *
   * `kind` is deliberately untouched. It was settled when the invitation was
   * written, and this call is the person saying yes to that arrangement rather
   * than choosing a different one; leaving the column alone also means this can
   * never silently downgrade a participant who reached it by mistake. The
   * service refuses that case before it gets here.
   *
   * `joinedAt` is re-stamped exactly as {@link acceptWithMedia} does, so a
   * watcher's row ages from the moment they accepted like everybody else's —
   * member ordering and the stewardship heir both read it.
   */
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

  /** Decline, leave, or be removed — all one act on the row, because none of
   *  them leaves anything worth keeping behind. */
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
