import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DbService } from './db.service';
import {
  AvatarRepository,
  ProfileRepository,
} from '../profile/profile.repository';
import {
  OverrideRepository,
  ScheduleRepository,
} from '../plans/plans.repository';
import { DeletedUserRepository, userPurgeStatements } from '@pendi/data';
import { StorageService } from '../storage/storage.service';

/** Erases ALL app data for a user — called by Better Auth on account deletion. */
@Injectable()
export class PurgeService {
  private readonly logger = new Logger(PurgeService.name);

  constructor(
    private readonly dbService: DbService,
    private readonly profiles: ProfileRepository,
    private readonly avatars: AvatarRepository,
    private readonly schedules: ScheduleRepository,
    private readonly overrides: OverrideRepository,
    private readonly deletedUsers: DeletedUserRepository,
    private readonly storage: StorageService,
  ) {}

  /**
   * Erase the user's app data. ONE exception: messages they sent into circles
   * they do NOT own survive, so group history stays readable, carrying a
   * `deleted_user` tombstone so they render as a generic "Deleted user". Both
   * disappear once every circle that held them is itself deleted — see
   * {@link sweepDeletedUserTombstones}.
   */
  async deleteAllUserData(userId: string): Promise<void> {
    await this.avatars.remove(userId).catch(() => undefined);
    await this.storage
      .deleteByPrefix(`avatars/${userId}/`)
      .catch(() => undefined);
    await this.storage
      .deleteByPrefix(`stories/${userId}/`)
      .catch(() => undefined);
    await this.profiles.remove(userId);
    await this.schedules.clearByUser(userId);
    const db = this.dbService.getDb();
    // Before the bulk purge below deletes the rows, while the circles still
    // exist to be listed.
    const [ownedCircleIds] = await db.query<[string[]]>(
      `SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid;`,
      { uid: userId },
    );
    for (const cid of ownedCircleIds ?? []) {
      await this.storage
        .deleteByPrefix(`circles/${cid}/`)
        .catch(() => undefined);
    }
    // Shared with the admin API's purge so the two paths cannot drift. It
    // re-covers what the repository calls above already removed, as a no-op.
    await db.query(userPurgeStatements().join('\n'), { uid: userId });
    void this.overrides; // composite-id table purged above by user filter

    const [survivors] = await db.query<[{ c?: number }[]]>(
      `SELECT count() AS c FROM message WHERE sender = $uid GROUP ALL;`,
      { uid: userId },
    );
    if ((survivors?.[0]?.c ?? 0) > 0) {
      await this.deletedUsers
        .mark(userId, new Date().toISOString())
        .catch((e: unknown) =>
          this.logger.warn(`Failed to tombstone deleted user ${userId}: ${e}`),
        );
    }
  }

  /**
   * Reclaim avatar uploads that were presigned but never finalized — the
   * orphaned S3 object, and the pending marker that points at it.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async sweepOrphanedUploads(): Promise<void> {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const pending = await this.avatars
      .pendingUploadsOlderThan(cutoff)
      .catch(() => []);
    for (const p of pending) {
      await this.storage.deleteObject(p.key).catch(() => undefined);
      await this.avatars.clearPending(p.userId).catch(() => undefined);
    }
    if (pending.length) {
      this.logger.log(`Swept ${pending.length} orphaned avatar upload(s).`);
    }
  }

  /**
   * Drop `deleted_user` tombstones whose messages are all gone: every circle
   * that held a deleted account's preserved messages has itself been deleted.
   * Once swept, the account leaves no trace.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async sweepDeletedUserTombstones(): Promise<void> {
    const removed = await this.deletedUsers
      .sweepWithoutMessages()
      .catch(() => 0);
    if (removed) {
      this.logger.log(`Swept ${removed} deleted-user tombstone(s).`);
    }
  }
}
