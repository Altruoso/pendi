import { Rhythm } from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Rhythms — the "pick it back up" tracker (docs/GOALS.md). Plain user-scoped
 * CRUD; the staleness ranking lives in `@pendi/engine`'s `rankRhythms`, shared
 * by the API and on-device mode. `track_rhythm` (chat) and the manual form both
 * land here, so the AI and form doors can't drift.
 */
export class RhythmRepository extends BaseRepository {
  protected tableName = "rhythm";

  async createFor(userId: string, rhythm: Omit<Rhythm, "id">): Promise<Rhythm> {
    const created = await this.create({ ...rhythm, user: userId });
    return Rhythm.parse(created);
  }

  async get(userId: string, id: string): Promise<Rhythm | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM rhythm WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = Rhythm.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async patch(
    userId: string,
    id: string,
    data: Partial<Omit<Rhythm, "id">>,
  ): Promise<Rhythm | null> {
    await this.db.query(
      `UPDATE rhythm MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE rhythm WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<Rhythm[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM rhythm WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Rhythm.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}
