import { BaseRepository } from "../base.repository";

/**
 * Tombstone for a hard-deleted account.
 *
 * When a user deletes their account we keep the CIRCLE messages they sent (so
 * group history stays intact), but their Better Auth `user` row is gone — so
 * those messages can no longer resolve to a live profile. A tombstone lets them
 * still resolve to a generic "Deleted user" identity. The record id IS the
 * original userId, so a `message.sender → tombstone` lookup is a point-read.
 *
 * A tombstone is created only when surviving messages remain, and is swept once
 * none do (i.e. once every circle that held the user's messages is itself
 * deleted — circle deletion drops the thread's messages). See `PurgeService`.
 */
export class DeletedUserRepository extends BaseRepository {
  protected tableName = "deleted_user";

  /** Record that an account was deleted (idempotent). */
  async mark(userId: string, at: string): Promise<void> {
    await this.db.query(
      `UPSERT type::record('deleted_user', $uid)
         CONTENT { user: $uid, deletedAt: $at };`,
      { uid: userId, at },
    );
  }

  /** The subset of `ids` that belong to deleted accounts. */
  async filterDeleted(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const [rows] = await this.db.query<[string[]]>(
      `SELECT VALUE user FROM deleted_user WHERE user IN $ids;`,
      { ids },
    );
    return new Set(rows ?? []);
  }

  /**
   * GC: drop tombstones whose messages are all gone (every circle that held
   * them has been deleted). Returns how many were swept.
   */
  async sweepWithoutMessages(): Promise<number> {
    const [removed] = await this.db.query<[unknown[]]>(
      `DELETE deleted_user
         WHERE user NOT IN (SELECT VALUE sender FROM message)
         RETURN BEFORE;`,
    );
    return Array.isArray(removed) ? removed.length : 0;
  }
}
