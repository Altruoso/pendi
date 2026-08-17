import { BaseRepository } from "../base.repository";
import { MAX_IN_LIST, queryInChunks } from "../internal/query";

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
  /** The device's IANA zone, captured at registration — the reliable source for
   *  "what time is it for this user" (profile location zones are only set on
   *  the Open-Meteo geocoding path). */
  timezone?: string;
  createdAt: string;
  lastSeenAt: string;
}

export type RegisterDeviceInput = Pick<
  DeviceTokenRow,
  "transport" | "platform" | "token"
> &
  Partial<Pick<DeviceTokenRow, "p256dh" | "auth" | "deviceId" | "timezone">>;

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
        timezone = $tz ?? NONE,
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
      tz: input.timezone ?? null,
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

  /**
   * All registered targets for a set of users (the broadcast fan-out).
   *
   * Chunked at {@link MAX_IN_LIST}, because this is the read whose audience is
   * a whole circle: past that length the `IN` list stops using
   * `device_token_user` and scans every token in the deployment. Callers treat
   * the result as a bag of targets, so the chunk order it arrives in is not
   * something any of them can observe.
   */
  async listForUsers(userIds: string[]): Promise<DeviceTokenRow[]> {
    const rows = await queryInChunks<unknown>(
      this.db,
      userIds,
      "ids",
      `SELECT *, meta::id(id) AS id FROM device_token WHERE user IN $ids;`,
    );
    return rows.flatMap((r) => {
      const row = this.toRow(r);
      return row ? [row] : [];
    });
  }

  /**
   * Most-recently-seen device IANA zone per user (batched). Time-of-day
   * sensitive sends resolve a user's wall clock from this when the profile
   * location carries no `timezone` — which, on a Google-Places deployment, is
   * nearly everyone. Users with no zone-carrying device are simply absent.
   *
   * Chunked at {@link MAX_IN_LIST}. The cron paths hand this thousands of
   * candidates at a time, so a single `IN` list would scan rather than seek on
   * every sweep. `ORDER BY lastSeenAt` still decides the winner per user
   * because `chunkIds` dedupes first: one user's rows never span two chunks, so
   * the last row seen for them is still their newest.
   */
  async timezonesForUsers(userIds: string[]): Promise<Map<string, string>> {
    const rows = await queryInChunks<unknown>(
      this.db,
      userIds,
      "ids",
      `SELECT user, timezone, lastSeenAt FROM device_token
        WHERE user IN $ids AND timezone != NONE
        ORDER BY lastSeenAt ASC;`,
    );
    // Ascending order means the newest write per user lands last and wins.
    const out = new Map<string, string>();
    for (const raw of rows) {
      const p = this.plain(raw);
      if (!p || typeof p.user !== "string" || typeof p.timezone !== "string") {
        continue;
      }
      out.set(p.user, p.timezone);
    }
    return out;
  }

  /**
   * Distinct users with at least one registered device. The candidate set for
   * any scheduled sender: a user with no device cannot be reached at all, so
   * walking every profile would be wasted work.
   *
   * The GROUP is load-bearing, not a tidy-up. Limiting device ROWS and
   * de-duplicating in memory silently drops users off the tail: someone with
   * four devices consumes four slots, so a single-device user who has not
   * opened the app lately falls outside the window and simply stops being
   * materialized, with nothing anywhere saying so. Grouping first makes the
   * limit mean what the name says — users, not tokens.
   */
  async usersWithDevices(limit = 20_000): Promise<string[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT user FROM device_token GROUP BY user LIMIT $lim;`,
      { lim: Math.max(1, Math.floor(limit)) },
    );
    const seen = new Set<string>();
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (p && typeof p.user === "string") seen.add(p.user);
    }
    return [...seen];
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

  /**
   * Append unless this user already has a row carrying the same `collapseKey`
   * within the last day.
   *
   * A `collapseKey` is the sender declaring "these are the same notification",
   * which makes it exactly the right inbox dedupe key. It matters because a
   * send can be attempted more than once for one logical event: a notice held
   * by quiet hours reports zero delivered, and senders that retry on that (the
   * release queue) would otherwise stack an identical row per attempt, so the
   * user wakes to three copies of one announcement.
   */
  async appendOnce(
    row: Omit<NotificationRow, "id">,
    collapseKey: string,
  ): Promise<void> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT id FROM notification
         WHERE user = $uid AND data.collapseKey = $ck AND createdAt > $since
         LIMIT 1;`,
      { uid: row.user, ck: collapseKey, since },
    );
    if (rows?.length) return;
    await this.append(row);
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

  /**
   * Prefs for many users in ONE query. A scheduled sender walking tens of
   * thousands of candidates every few minutes cannot afford a round trip each;
   * users with no stored blob are simply absent, and the caller applies the
   * schema defaults for them exactly as the single-user read does.
   */
  async getPrefsForUsers(
    userIds: string[],
  ): Promise<Map<string, Record<string, boolean>>> {
    if (!userIds.length) return new Map();
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, prefs FROM notification_prefs
        WHERE meta::id(id) IN $ids;`,
      { ids: userIds },
    );
    const out = new Map<string, Record<string, boolean>>();
    for (const raw of rows ?? []) {
      const p = this.plain(raw);
      if (!p || typeof p.id !== "string") continue;
      if (p.prefs && typeof p.prefs === "object") {
        out.set(p.id, p.prefs as Record<string, boolean>);
      }
    }
    return out;
  }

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

  // ── Quiet hours (its own `notification_quiet_hours:⟨userId⟩` record for the
  //    same reason the prefs blob has one: setPrefs writes CONTENT, which
  //    REPLACES the record, so a field sharing it would vanish on the next
  //    category toggle) ─────────────────────────────────────────────────────

  async getQuietHours(userId: string): Promise<Record<string, unknown> | null> {
    const [rows] = await this.db.query<[{ quietHours?: unknown }[]]>(
      `SELECT quietHours FROM type::record('notification_quiet_hours', $uid);`,
      { uid: userId },
    );
    const quietHours = rows?.[0]?.quietHours;
    return quietHours && typeof quietHours === "object"
      ? (quietHours as Record<string, unknown>)
      : null;
  }

  async setQuietHours(
    userId: string,
    quietHours: Record<string, unknown>,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('notification_quiet_hours', $uid) CONTENT $data;`,
      { uid: userId, data: { quietHours } },
    );
  }

  async purgeQuietHoursForUser(userId: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('notification_quiet_hours', $uid);`,
      { uid: userId },
    );
  }
}
