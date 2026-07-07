import { BaseRepository } from "../base.repository";

/** Minimal public account info (from the Better Auth `user` table). */
export interface PublicUserRow {
  id: string;
  name: string;
  email: string;
}

/** Read-only views over Better Auth's `user` table (it owns the writes). */
export class UserRepository extends BaseRepository {
  protected tableName = "user";

  async findByEmail(email: string): Promise<PublicUserRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT meta::id(id) AS id, name, email FROM user
        WHERE string::lowercase(email) = string::lowercase($email) LIMIT 1;`,
      { email },
    );
    const r = rows?.[0];
    return r
      ? {
          id: String(r.id),
          name: String(r.name ?? ""),
          email: String(r.email ?? ""),
        }
      : null;
  }

  async publicById(userId: string): Promise<PublicUserRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT meta::id(id) AS id, name, email FROM type::record('user', $uid);`,
      { uid: userId },
    );
    const r = rows?.[0];
    return r
      ? {
          id: String(r.id),
          name: String(r.name ?? ""),
          email: String(r.email ?? ""),
        }
      : null;
  }

  async emailById(userId: string): Promise<string | null> {
    return (await this.publicById(userId))?.email ?? null;
  }

  /** Resolve our userId from the Dodo customer id (stored on the Better Auth
   *  `user` row by the Dodo plugin's `createCustomerOnSignUp`). Used to map an
   *  incoming Dodo webhook back to the account. */
  async byDodoCustomerId(customerId: string): Promise<string | null> {
    const [rows] = await this.db.query<[{ id?: unknown }[]]>(
      `SELECT meta::id(id) AS id FROM user WHERE dodoCustomerId = $cid LIMIT 1;`,
      { cid: customerId },
    );
    return rows?.[0]?.id != null ? String(rows[0].id) : null;
  }

  /** Every account id (billing backfill / admin sweeps). */
  async allIds(): Promise<string[]> {
    const [rows] = await this.db.query<[{ id?: unknown }[]]>(
      `SELECT meta::id(id) AS id FROM user;`,
    );
    return (rows ?? [])
      .map((r) => (r?.id != null ? String(r.id) : ""))
      .filter(Boolean);
  }

  /** The Better Auth `user.image` (an OAuth provider's picture URL), or null. */
  async imageById(userId: string): Promise<string | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT image FROM type::record('user', $uid);`,
      { uid: userId },
    );
    const img = rows?.[0]?.image;
    return typeof img === "string" && img.length > 0 ? img : null;
  }

  /** Whether the account is suspended (admin moderation). */
  async isBanned(userId: string): Promise<boolean> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT banned FROM type::record('user', $uid);`,
      { uid: userId },
    );
    return rows?.[0]?.banned === true;
  }

  /** Suspend / reinstate an account (admin moderation). */
  async setBanned(
    userId: string,
    banned: boolean,
    reason?: string,
  ): Promise<void> {
    const data: Record<string, unknown> = banned
      ? {
          banned: true,
          bannedReason: reason ?? null,
          bannedAt: new Date().toISOString(),
        }
      : { banned: false, bannedReason: null, bannedAt: null };
    await this.db.query(`UPDATE type::record('user', $uid) MERGE $data;`, {
      uid: userId,
      data,
    });
  }
}
