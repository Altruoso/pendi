import { BaseRepository } from "../base.repository";

/** A registered push target. `token` is the FCM/APNs token OR — for webpush —
 *  the subscription endpoint (its natural unique key), with the keys alongside. */
export interface DeviceTokenRow {
  id: string;
  user: string;
  transport: "fcm" | "apns" | "webpush";
  platform: "android" | "ios" | "web" | "desktop";
  token: string;
  p256dh?: string;
  auth?: string;
  deviceId?: string;
  createdAt: string;
  lastSeenAt: string;
}

export type RegisterDeviceInput = Pick<
  DeviceTokenRow,
  "transport" | "platform" | "token"
> &
  Partial<Pick<DeviceTokenRow, "p256dh" | "auth" | "deviceId">>;

/** Per-user device push tokens. The `token` column is UNIQUE, so registration
 *  is delete-then-create: a re-registered token replaces its prior row (which
 *  also re-homes a token that moved to a different account). */
export class DeviceTokenRepository extends BaseRepository {
  protected tableName = "device_token";

  private toRow(row: unknown): DeviceTokenRow | null {
    const p = this.plain(row);
    return p ? (p as unknown as DeviceTokenRow) : null;
  }

  async register(userId: string, input: RegisterDeviceInput): Promise<void> {
    const now = new Date().toISOString();
    await this.db.query(
      // `$token` is a SurrealDB-protected variable (the session auth token), so
      // the bind param is `$tok`; the `token` column itself is fine.
      `DELETE device_token WHERE token = $tok;
       CREATE device_token CONTENT $data;`,
      {
        tok: input.token,
        data: {
          user: userId,
          transport: input.transport,
          platform: input.platform,
          token: input.token,
          ...(input.p256dh ? { p256dh: input.p256dh } : {}),
          ...(input.auth ? { auth: input.auth } : {}),
          ...(input.deviceId ? { deviceId: input.deviceId } : {}),
          createdAt: now,
          lastSeenAt: now,
        },
      },
    );
  }

  /** All registered targets for a set of users (the broadcast fan-out). */
  async listForUsers(userIds: string[]): Promise<DeviceTokenRow[]> {
    if (!userIds.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM device_token WHERE user IN $ids;`,
      { ids: userIds },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /** Drop a single token (stale-token pruning). */
  async deleteByToken(token: string): Promise<void> {
    await this.db.query(`DELETE device_token WHERE token = $tok;`, {
      tok: token,
    });
  }

  /** Unregister a token for a specific user (logout). */
  async deleteByTokenForUser(userId: string, token: string): Promise<void> {
    await this.db.query(
      `DELETE device_token WHERE user = $uid AND token = $tok;`,
      { uid: userId, tok: token },
    );
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE device_token WHERE user = $uid;`, {
      uid: userId,
    });
  }
}

/** A delivered/queued in-app notification (audit + a future inbox UI). */
export interface NotificationRow {
  id: string;
  user: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  createdAt: string;
  readAt?: string;
}

export class NotificationRepository extends BaseRepository {
  protected tableName = "notification";

  private toRow(row: unknown): NotificationRow | null {
    const p = this.plain(row);
    return p ? (p as unknown as NotificationRow) : null;
  }

  async append(row: Omit<NotificationRow, "id">): Promise<void> {
    await this.db.query(`CREATE notification CONTENT $data;`, { data: row });
  }

  async listForUser(userId: string, limit = 50): Promise<NotificationRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM notification
         WHERE user = $uid ORDER BY createdAt DESC LIMIT $limit;`,
      { uid: userId, limit },
    );
    return (rows ?? []).flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  async markRead(userId: string, id: string): Promise<void> {
    await this.db.query(
      `UPDATE type::record('notification', $id) SET readAt = $now
         WHERE user = $uid;`,
      { id, uid: userId, now: new Date().toISOString() },
    );
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE notification WHERE user = $uid;`, {
      uid: userId,
    });
  }

  // ── Per-category preferences (own `notification_prefs:⟨userId⟩` record so the
  //    profile's CONTENT-replace save never clobbers them) ─────────────────────

  async getPrefs(userId: string): Promise<Record<string, boolean> | null> {
    const [rows] = await this.db.query<[{ prefs?: unknown }[]]>(
      `SELECT prefs FROM type::record('notification_prefs', $uid);`,
      { uid: userId },
    );
    const prefs = rows?.[0]?.prefs;
    return prefs && typeof prefs === "object"
      ? (prefs as Record<string, boolean>)
      : null;
  }

  async setPrefs(
    userId: string,
    prefs: Record<string, boolean>,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('notification_prefs', $uid) CONTENT $data;`,
      { uid: userId, data: { prefs } },
    );
  }

  async purgePrefsForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('notification_prefs', $uid);`, {
      uid: userId,
    });
  }
}
