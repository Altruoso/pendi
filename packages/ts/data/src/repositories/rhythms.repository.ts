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

  /** Ambient capture: a rhythm "done" on `day` bumps the shared per-day counter
   *  (`activity_counter`), so a Tracker over this rhythm is filled automatically —
   *  no opt-in. Written HERE (the one write point both the form and chat `track_rhythm`
   *  doors share) so tracking can never drift from the tick. */
  private async captureDone(
    userId: string,
    rhythmId: string,
    day: string,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('activity_counter', [$u, 'rhythm', $r, $d])
         SET user = $u, kind = 'rhythm', ref = $r, day = $d,
             count = (count ?? 0) + 1, updatedAt = $t;`,
      { u: userId, r: rhythmId, d: day, t: new Date().toISOString() },
    );
  }

  async createFor(userId: string, rhythm: Omit<Rhythm, "id">): Promise<Rhythm> {
    const created = await this.create({ ...rhythm, user: userId });
    const parsed = Rhythm.parse(created);
    if (typeof rhythm.lastDoneAt === "string") {
      await this.captureDone(userId, parsed.id, rhythm.lastDoneAt);
    }
    return parsed;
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
    // A tick sets lastDoneAt; capture only when it CHANGES to a new day, so a
    // rename (or a re-save of the same date) never double-counts.
    const ticking = typeof data.lastDoneAt === "string";
    const prior = ticking ? await this.get(userId, id) : null;
    await this.db.query(
      `UPDATE rhythm MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    const updated = await this.get(userId, id);
    if (ticking && updated && data.lastDoneAt !== prior?.lastDoneAt) {
      await this.captureDone(userId, id, data.lastDoneAt as string);
    }
    return updated;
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
