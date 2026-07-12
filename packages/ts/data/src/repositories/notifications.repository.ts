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

/** Per-user device push tokens. The `token` column is UNIQUE; registration is
 *  a single atomic UPSERT keyed on it — updating (and re-homing to a new
 *  account) an existing row, or creating one when the token is new. The app
 *  registers on launch AND on login, so the same token races itself routinely;
 *  the old delete-then-create pattern lost that race as either a transaction
 *  conflict or a unique-index violation. */
export class DeviceTokenRepository extends BaseRepository {
  protected tableName = "device_token";

  private toRow(row: unknown): DeviceTokenRow | null {
    const p = this.plain(row);
    return p ? (p as unknown as DeviceTokenRow) : null;
  }

  async register(userId: string, input: RegisterDeviceInput): Promise<void> {
    const now = new Date().toISOString();
    // `$token` AND `$auth` are SurrealDB-protected variables (session auth),
    // so those bind params are `$tok`/`$authKey`; the COLUMNS keep their names.
    // `createdAt` survives re-registration; everything else reflects the
    // latest register. Optional webpush/device fields are cleared (NONE) when
    // absent so a row re-homed from webpush to FCM can't keep stale keys.
    const query = `UPSERT device_token SET
        user = $user,
        transport = $transport,
        platform = $platform,
        token = $tok,
        p256dh = $p256 ?? NONE,
        auth = $authKey ?? NONE,
        deviceId = $devId ?? NONE,
        createdAt = createdAt ?? $now,
        lastSeenAt = $now
      WHERE token = $tok;`;
    const params = {
      user: userId,
      transport: input.transport,
      platform: input.platform,
      tok: input.token,
      p256: input.p256dh ?? null,
      authKey: input.auth ?? null,
      devId: input.deviceId ?? null,
      now,
    };
    // Concurrent same-token registrations can still trip SurrealDB's optimistic
    // engine ("Transaction conflict … can be retried") or, in the create case,
    // the unique index. Both mean "someone else just wrote this row" — a short
    // retry lands the UPSERT on the winner's row.
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        await new Promise((r) =>
          setTimeout(r, 40 * attempt + Math.random() * 60),
        );
      }
      try {
        await this.db.query(query, params);
        return;
      } catch (e) {
        lastErr = e;
        const msg = e instanceof Error ? e.message : String(e);
        if (
          !/can be retried|Transaction conflict|already contains/i.test(msg)
        ) {
          throw e;
        }
      }
    }
    throw lastErr;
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
