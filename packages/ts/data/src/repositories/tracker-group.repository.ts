import { TrackerGroup } from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Reusable tracker collections ("Family" = a set of people, "Anime" = a set of
 * shows / a filter). One row per group; a group holds WHO/WHAT (members) and a
 * tracker references it by id + pairs it with a metric + fold. Same shape on the
 * server and the embedded on-device engine (local parity). Mirrors
 * {@link TrackerRepository}.
 */
export class TrackerGroupRepository extends BaseRepository {
  protected tableName = "tracker_group";

  async createFor(
    userId: string,
    g: Omit<TrackerGroup, "id">,
  ): Promise<TrackerGroup> {
    const created = await this.create({ ...g, user: userId });
    return TrackerGroup.parse(created);
  }

  async listByUser(userId: string): Promise<TrackerGroup[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_group WHERE ${USER_WHERE} ORDER BY createdAt ASC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => TrackerGroup.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async get(userId: string, id: string): Promise<TrackerGroup | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM tracker_group WHERE meta::id(id) = $gid AND ${USER_WHERE} LIMIT 1;`,
      { gid: id, uid: userId },
    );
    const parsed = TrackerGroup.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  /** Merge meta/members (whole `members` array replaced when passed). */
  async patch(
    userId: string,
    id: string,
    patch: Partial<Omit<TrackerGroup, "id">>,
  ): Promise<TrackerGroup | null> {
    await this.db.query(
      `UPDATE tracker_group MERGE $__data WHERE meta::id(id) = $gid AND ${USER_WHERE};`,
      { __data: patch, gid: id, uid: userId },
    );
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE tracker_group WHERE meta::id(id) = $gid AND ${USER_WHERE};`,
      { gid: id, uid: userId },
    );
  }
}
