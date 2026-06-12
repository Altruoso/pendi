import { HealthSnapshot } from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * The latest compact device-health snapshot per user (`health_snapshot:⟨userId⟩`)
 * — synced by the native app so the web (and server-side plan generation)
 * see the same sleep/energy guidance. One row per account, always the
 * newest; deleting it is the "stop syncing" privacy action.
 */
export class HealthSnapshotRepository extends BaseRepository {
  protected tableName = "health_snapshot";

  async get(userId: string): Promise<HealthSnapshot | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('health_snapshot', $uid);`,
      { uid: userId },
    );
    if (!rows?.[0]) return null;
    const parsed = HealthSnapshot.safeParse(rows[0]);
    return parsed.success ? parsed.data : null;
  }

  async save(userId: string, snapshot: HealthSnapshot): Promise<void> {
    await this.db.query(
      `UPSERT type::record('health_snapshot', $uid) CONTENT $data;`,
      { uid: userId, data: snapshot },
    );
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('health_snapshot', $uid);`, {
      uid: userId,
    });
  }
}
