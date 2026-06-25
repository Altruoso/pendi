import { BaseRepository } from "../base.repository";

// ── Stored row shapes ────────────────────────────────────────────────────────

/** A circle (shared group) — normal surreal record id. */
export interface CircleRow {
  id: string;
  owner: string;
  name: string;
  emoji?: string;
  color?: string;
  /** S3 key of the uploaded circle photo (`circles/{circleId}/…`), if any.
   *  Server-internal — the wire `Circle` exposes a presigned `iconUrl` instead. */
  iconKey?: string;
  createdAt: string;
}

/** Membership edge — composite NATURAL id [circleId, userId]. */
export interface CircleMemberRow {
  circle: string;
  user: string;
  role: "owner" | "member";
  /** Whether this member shares their open-hours availability with the circle. */
  shareAvailability: boolean;
  joinedAt: string;
}

/**
 * An emailed invite. `circle` is the circle id, or "" for a friend-only invite.
 * `invitedUserId` is bound once an account with `email` exists (claim-on-login).
 */
export interface InviteRow {
  id: string;
  inviter: string;
  email: string; // always lowercased
  invitedUserId?: string;
  circle: string; // "" === friend-only
  token: string;
  status: "pending" | "accepted" | "declined" | "revoked";
  createdAt: string;
  lastEmailedAt?: string;
  respondedAt?: string;
}

export type HangoutRecurrenceRow =
  | { kind: "once"; date: string }
  | { kind: "weekly"; days: string[]; anchorDate: string };

export interface HangoutRsvpRow {
  user: string;
  status: "pending" | "going" | "declined";
}

/** A circle hangout (one-time or weekly) — normal surreal record id. */
export interface HangoutRow {
  id: string;
  circle: string;
  organizer: string;
  title: string;
  startLocal: string;
  durationMin: number;
  recurrence: HangoutRecurrenceRow;
  rsvps: HangoutRsvpRow[];
  createdAt: string;
}

// ── Circles ──────────────────────────────────────────────────────────────────

export class CircleRepository extends BaseRepository {
  protected tableName = "circle";

  async createRow(row: Omit<CircleRow, "id">): Promise<CircleRow> {
    const created = await this.create(row);
    return created as unknown as CircleRow;
  }

  async byId(id: string): Promise<CircleRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM circle WHERE meta::id(id) = $cid LIMIT 1;`,
      { cid: id },
    );
    return (this.plain(rows?.[0]) as CircleRow | null) ?? null;
  }

  async byIds(ids: string[]): Promise<CircleRow[]> {
    if (!ids.length) return [];
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM circle WHERE meta::id(id) IN $ids;`,
      { ids },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as CircleRow] : [];
    });
  }

  async update(
    id: string,
    patch: Partial<Pick<CircleRow, "name" | "emoji" | "color" | "iconKey">>,
  ): Promise<void> {
    await this.db.query(
      `UPDATE circle MERGE $__data WHERE meta::id(id) = $cid;`,
      { __data: patch, cid: id },
    );
  }

  /** Drop the circle photo key (MERGE can't unset, so SET … = NONE). */
  async clearIcon(id: string): Promise<void> {
    await this.db.query(
      `UPDATE circle SET iconKey = NONE WHERE meta::id(id) = $cid;`,
      { cid: id },
    );
  }

  async remove(id: string): Promise<void> {
    await this.db.query(`DELETE circle WHERE meta::id(id) = $cid;`, {
      cid: id,
    });
  }
}

// ── Memberships (composite id [circleId, userId]) ────────────────────────────

export class CircleMembershipRepository extends BaseRepository {
  protected tableName = "circle_member";

  async add(row: CircleMemberRow): Promise<void> {
    await this.db.query(
      `UPSERT type::record('circle_member', [$cid, $uid]) CONTENT $data;`,
      { cid: row.circle, uid: row.user, data: row },
    );
  }

  async get(circleId: string, userId: string): Promise<CircleMemberRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT circle, user, role, shareAvailability, joinedAt
         FROM type::record('circle_member', [$cid, $uid]);`,
      { cid: circleId, uid: userId },
    );
    return (this.plain(rows?.[0]) as CircleMemberRow | null) ?? null;
  }

  async listByCircle(circleId: string): Promise<CircleMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT circle, user, role, shareAvailability, joinedAt
         FROM circle_member WHERE circle = $cid;`,
      { cid: circleId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as CircleMemberRow] : [];
    });
  }

  async listByUser(userId: string): Promise<CircleMemberRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT circle, user, role, shareAvailability, joinedAt
         FROM circle_member WHERE user = $uid;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as CircleMemberRow] : [];
    });
  }

  async setShare(
    circleId: string,
    userId: string,
    share: boolean,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('circle_member', [$cid, $uid])
         MERGE { shareAvailability: $share };`,
      { cid: circleId, uid: userId, share },
    );
  }

  async remove(circleId: string, userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('circle_member', [$cid, $uid]);`, {
      cid: circleId,
      uid: userId,
    });
  }

  async removeAllForCircle(circleId: string): Promise<void> {
    await this.db.query(`DELETE circle_member WHERE circle = $cid;`, {
      cid: circleId,
    });
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE circle_member WHERE user = $uid;`, {
      uid: userId,
    });
  }
}

// ── Invites ──────────────────────────────────────────────────────────────────

export class InviteRepository extends BaseRepository {
  protected tableName = "invite";

  /** A still-open invite for this (inviter, email, circle) triple, if any. */
  async findOpen(
    inviter: string,
    email: string,
    circle: string,
  ): Promise<InviteRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM invite
         WHERE inviter = $i AND email = $e AND circle = $c AND status = 'pending'
         LIMIT 1;`,
      { i: inviter, e: email, c: circle },
    );
    return (this.plain(rows?.[0]) as InviteRow | null) ?? null;
  }

  async createRow(row: Omit<InviteRow, "id">): Promise<InviteRow> {
    const created = await this.create(row);
    return created as unknown as InviteRow;
  }

  async byId(id: string): Promise<InviteRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM invite WHERE meta::id(id) = $id LIMIT 1;`,
      { id },
    );
    return (this.plain(rows?.[0]) as InviteRow | null) ?? null;
  }

  async byToken(token: string): Promise<InviteRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM invite WHERE token = $t LIMIT 1;`,
      { t: token },
    );
    return (this.plain(rows?.[0]) as InviteRow | null) ?? null;
  }

  /** Newest time ANY invite to this address was emailed — drives the cooldown. */
  async lastEmailedAt(email: string): Promise<string | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT lastEmailedAt FROM invite
         WHERE email = $e AND lastEmailedAt != NONE
         ORDER BY lastEmailedAt DESC LIMIT 1;`,
      { e: email },
    );
    const at = rows?.[0]?.lastEmailedAt;
    return typeof at === "string" ? at : null;
  }

  async setStatus(
    id: string,
    status: InviteRow["status"],
    respondedAt: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE invite MERGE { status: $s, respondedAt: $at } WHERE meta::id(id) = $id;`,
      { s: status, at: respondedAt, id },
    );
  }

  async touchEmailed(id: string, at: string): Promise<void> {
    await this.db.query(
      `UPDATE invite MERGE { lastEmailedAt: $at } WHERE meta::id(id) = $id;`,
      { at, id },
    );
  }

  /** Pending invites addressed to this account (after claim-on-login binding). */
  async listIncomingForUser(userId: string): Promise<InviteRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM invite
         WHERE invitedUserId = $uid AND status = 'pending'
         ORDER BY createdAt DESC LIMIT 200;`,
      { uid: userId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as InviteRow] : [];
    });
  }

  /** Bind pending invites sent to my address before I had an account. */
  async claimByEmail(userId: string, email: string): Promise<void> {
    await this.db.query(
      `UPDATE invite SET invitedUserId = $uid
         WHERE email = $e AND status = 'pending' AND invitedUserId = NONE;`,
      { uid: userId, e: email },
    );
  }

  async listForCircle(circleId: string): Promise<InviteRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM invite
         WHERE circle = $cid AND status = 'pending' ORDER BY createdAt DESC;`,
      { cid: circleId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as InviteRow] : [];
    });
  }

  async removeForCircle(circleId: string): Promise<void> {
    await this.db.query(`DELETE invite WHERE circle = $cid;`, {
      cid: circleId,
    });
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(
      `DELETE invite WHERE inviter = $uid OR invitedUserId = $uid;`,
      { uid: userId },
    );
  }
}

// ── Availability windows (one record per user, keyed by user id) ─────────────

export interface StoredAvailabilityWindow {
  id: string;
  /** "weekly" (default for legacy rows) or "once". */
  kind?: "weekly" | "once";
  days: string[];
  /** ISO date — only for kind "once". */
  date?: string;
  start: string;
  end: string;
  /** Reserve to one circle; unset = open to all circles. */
  circleId?: string;
  label?: string;
}

export class AvailabilityWindowRepository extends BaseRepository {
  protected tableName = "availability_window";

  async getFor(userId: string): Promise<StoredAvailabilityWindow[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT windows FROM type::record('availability_window', $uid);`,
      { uid: userId },
    );
    const windows = rows?.[0]?.windows;
    return Array.isArray(windows)
      ? (windows as StoredAvailabilityWindow[])
      : [];
  }

  async replaceFor(
    userId: string,
    windows: StoredAvailabilityWindow[],
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('availability_window', $uid)
         CONTENT { user: $uid, windows: $windows };`,
      { uid: userId, windows },
    );
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('availability_window', $uid);`, {
      uid: userId,
    });
  }
}

// ── Availability visibility grants (one record per user) ─────────────────────

export interface StoredGrant {
  id: string;
  scope: "everyone" | "circle" | "person";
  /** circle id (scope "circle") or user id (scope "person"). */
  target?: string;
  /** ISO datetime; unset = forever. */
  expiresAt?: string;
  createdAt: string;
}

export class AvailabilityGrantRepository extends BaseRepository {
  protected tableName = "availability_grant";

  async getFor(userId: string): Promise<StoredGrant[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT grants FROM type::record('availability_grant', $uid);`,
      { uid: userId },
    );
    const grants = rows?.[0]?.grants;
    return Array.isArray(grants) ? (grants as StoredGrant[]) : [];
  }

  async setFor(userId: string, grants: StoredGrant[]): Promise<void> {
    await this.db.query(
      `UPSERT type::record('availability_grant', $uid)
         CONTENT { user: $uid, grants: $grants };`,
      { uid: userId, grants },
    );
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(`DELETE type::record('availability_grant', $uid);`, {
      uid: userId,
    });
  }
}

// ── Hangouts ─────────────────────────────────────────────────────────────────

export class HangoutRepository extends BaseRepository {
  protected tableName = "hangout";

  async createRow(row: Omit<HangoutRow, "id">): Promise<HangoutRow> {
    const created = await this.create(row);
    return created as unknown as HangoutRow;
  }

  async byId(id: string): Promise<HangoutRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM hangout WHERE meta::id(id) = $hid LIMIT 1;`,
      { hid: id },
    );
    return (this.plain(rows?.[0]) as HangoutRow | null) ?? null;
  }

  async listByCircle(circleId: string): Promise<HangoutRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM hangout
         WHERE circle = $cid ORDER BY createdAt DESC LIMIT 200;`,
      { cid: circleId },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as HangoutRow] : [];
    });
  }

  /** Every weekly hangout across all circles — the cron materializes these.
   *  No LIMIT: the daily cron must see them all (truncation would silently drop
   *  occurrences). */
  async listActiveRecurring(): Promise<HangoutRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM hangout WHERE recurrence.kind = 'weekly';`,
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as HangoutRow] : [];
    });
  }

  async setRsvps(id: string, rsvps: HangoutRsvpRow[]): Promise<void> {
    await this.db.query(
      `UPDATE hangout MERGE { rsvps: $rsvps } WHERE meta::id(id) = $hid;`,
      { rsvps, hid: id },
    );
  }

  async remove(id: string): Promise<void> {
    await this.db.query(`DELETE hangout WHERE meta::id(id) = $hid;`, {
      hid: id,
    });
  }

  async removeForCircle(circleId: string): Promise<void> {
    await this.db.query(`DELETE hangout WHERE circle = $cid;`, {
      cid: circleId,
    });
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE hangout WHERE organizer = $uid;`, {
      uid: userId,
    });
  }
}
