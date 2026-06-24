import { DashboardState } from "@pendi/types";
import { BaseRepository } from "../base.repository";

/**
 * A user's home dashboards (the customizable widget board), keyed by user id
 * (`dashboard:⟨userId⟩` — one row per account). The board JSON is stored
 * verbatim; @pendi/widgets owns the strict widget shape, so this just persists
 * and returns what the client sent (validated loosely via DashboardState).
 */
export class DashboardRepository extends BaseRepository {
  protected tableName = "dashboard";

  async get(userId: string): Promise<DashboardState | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('dashboard', $uid);`,
      { uid: userId },
    );
    if (!rows?.[0]) return null;
    const parsed = DashboardState.safeParse(rows[0]);
    return parsed.success ? parsed.data : null;
  }

  async save(userId: string, state: DashboardState): Promise<DashboardState> {
    await this.db.query(
      `UPSERT type::record('dashboard', $uid) CONTENT $data;`,
      {
        uid: userId,
        data: state,
      },
    );
    return state;
  }

  async remove(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('dashboard', $uid);`, {
      uid: userId,
    });
  }
}
