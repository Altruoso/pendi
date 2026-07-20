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
   * Erase the user's app data. One exception: messages they sent into circles
   * they do NOT own are kept, so group history stays readable — the message
   * deletes below drop only their DMs and the threads of circles they own
   * (which are deleted whole). Surviving messages get a `deleted_user`
   * tombstone so they still render as a generic "Deleted user"; the tombstone
   * (and those messages) disappear once every circle that held them is itself
   * deleted — see `sweepDeletedUserTombstones`.
   */
  async deleteAllUserData(userId: string): Promise<void> {
    await this.avatars.remove(userId).catch(() => undefined);
    // Drop every media object this user owns (avatars + stories + staged uploads).
    await this.storage
      .deleteByPrefix(`avatars/${userId}/`)
      .catch(() => undefined);
    await this.storage
      .deleteByPrefix(`stories/${userId}/`)
      .catch(() => undefined);
    // Custom cover art (pursuits + tracked media), incl. staged orphans.
    await this.storage
      .deleteByPrefix(`covers/${userId}/`)
      .catch(() => undefined);
    await this.profiles.remove(userId);
    await this.schedules.clearByUser(userId);
    const db = this.dbService.getDb();
    // Drop the S3 photos of every circle this user owns (the rows themselves are
    // deleted in the bulk query below) — done first, while the circles still exist.
    const [ownedCircleIds] = await db.query<[string[]]>(
      `SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid;`,
      { uid: userId },
    );
    for (const cid of ownedCircleIds ?? []) {
      await this.storage
        .deleteByPrefix(`circles/${cid}/`)
        .catch(() => undefined);
    }
    // The statement list is shared with the admin API's purge (@pendi/data's
    // `userPurgeStatements`) so the two paths can never drift. It also covers
    // friendship/meetup and the profile/avatar/schedule rows the repo calls
    // above already removed (re-deletes are no-ops).
    await db.query(userPurgeStatements().join('\n'), { uid: userId });
    void this.overrides; // composite-id table purged above by user filter

    // If any of their messages survived (circle messages they didn't own),
    // tombstone the account so those messages resolve to "Deleted user".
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
   * Reclaim avatar uploads that were presigned but never finalized (client
   * crashed / abandoned the picker). Reads-then-hides expired by the lazy
   * filter elsewhere; here we just drop the orphaned S3 object + pending markers.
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
   * Drop `deleted_user` tombstones whose messages are all gone — i.e. every
   * circle that held a deleted account's preserved messages has itself been
   * deleted (circle deletion drops the thread's messages). Once swept, the
   * account leaves no trace.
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
