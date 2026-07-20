import { Pursuit } from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Pursuits — finite, project-based leisure (docs/GOALS.md). Plain user-scoped
 * CRUD; the progress math (clamping, auto-completion, log caps) lives in
 * `@pendi/engine`'s `applyProgressLog`, shared by the API and local mode.
 */
export class PursuitRepository extends BaseRepository {
  protected tableName = "pursuit";

  async createFor(
    userId: string,
    pursuit: Omit<Pursuit, "id">,
  ): Promise<Pursuit> {
    const created = await this.create({ ...pursuit, user: userId });
    return Pursuit.parse(created);
  }

  async get(userId: string, id: string): Promise<Pursuit | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM pursuit WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = Pursuit.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async patch(
    userId: string,
    id: string,
    data: Partial<Omit<Pursuit, "id">>,
  ): Promise<Pursuit | null> {
    await this.db.query(
      `UPDATE pursuit MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE pursuit WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<Pursuit[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM pursuit WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Pursuit.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  /** Link a pursuit's custom cover to a library item the user owns (or clear
   *  the link — MERGE can't unset, so the clear is an explicit SET NONE).
   *  Only the LINK lives here; the library item is the user's asset and is
   *  never touched. Ownership/image checks belong to the caller. */
  async setCoverItemId(
    userId: string,
    id: string,
    itemId: string | null,
  ): Promise<void> {
    if (itemId == null) {
      await this.db.query(
        `UPDATE pursuit SET coverItemId = NONE WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
        { tid: id, uid: userId },
      );
      return;
    }
    await this.db.query(
      `UPDATE pursuit MERGE { coverItemId: $itemId } WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId, itemId },
    );
  }

  /** Unset `completedAt` (a correction re-opened a done pursuit) — MERGE
   *  can't remove a field, so this is an explicit UNSET-style update. */
  async clearCompletion(userId: string, id: string): Promise<void> {
    await this.db.query(
      `UPDATE pursuit SET completedAt = NONE WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  /** The pursuit promoted from a tracked media item, if one exists (dedup). */
  async byMediaId(userId: string, mediaId: string): Promise<Pursuit | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM pursuit WHERE mediaId = $mid AND ${USER_WHERE} LIMIT 1;`,
      { mid: mediaId, uid: userId },
    );
    const parsed = Pursuit.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }
}
