import { BaseRepository } from "../base.repository";

/**
 * A global app-config singleton, keyed by domain (e.g. "support"). Fixed-id
 * records (`config:support`) — the same singleton shape as health_snapshot /
 * notification_prefs. Written by the admin console, read by the main API.
 */
export interface ConfigRow {
  /** The config key (meta::id of the record), e.g. "support". */
  id: string;
  /** A community Discord invite URL surfaced on the About / support page. */
  discordUrl?: string;
  /** Which illustration kit the signed-out welcome screen uses (`brand` key). */
  welcomeKit?: "retro-warm" | "pendulum";
  /**
   * The static-asset cache epoch (`assets` key) — a monotonically increasing
   * integer the app stamps onto mutable asset urls so bumping it changes their
   * cache key. Absent until it has ever been bumped, which is a real state: the
   * app then stamps nothing and the urls stay exactly as deployed.
   */
  version?: number;
  /** Whether the value is live; `false` keeps it stored but hides it from apps. */
  enabled: boolean;
  /** ISO timestamp of the last write. */
  updatedAt: string;
  /** Email of the admin who last changed it (audit aid). */
  updatedBy?: string;
}

export class ConfigRepository extends BaseRepository {
  protected tableName = "config";

  /** Read a config singleton by key; null when unset. */
  async get(key: string): Promise<ConfigRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('config', $key)`,
      { key },
    );
    const p = this.plain(rows?.[0]);
    return p ? (p as unknown as ConfigRow) : null;
  }

  /** Create-or-update a config singleton; stamps `updatedAt`. */
  async upsert(
    key: string,
    data: Partial<Omit<ConfigRow, "id" | "updatedAt">>,
  ): Promise<ConfigRow | null> {
    await this.db.query(`UPSERT type::record('config', $key) MERGE $__data`, {
      key,
      __data: { ...data, updatedAt: new Date().toISOString() },
    });
    return this.get(key);
  }

  /** Remove a config singleton entirely. */
  async remove(key: string): Promise<void> {
    await this.delete(key);
  }
}
