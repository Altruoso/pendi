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
import {
  FriendshipRepository,
  MeetupRepository,
} from '../social/social.repository';
import { DeletedUserRepository } from '@pendi/data';
import { StorageService } from '../storage/storage.service';

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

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
    private readonly friendships: FriendshipRepository,
    private readonly meetups: MeetupRepository,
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
    await db.query(
      `DELETE override WHERE ${USER_WHERE};
       DELETE tracked_media WHERE ${USER_WHERE};
       DELETE todo WHERE ${USER_WHERE};
       DELETE reminder WHERE ${USER_WHERE};
       DELETE focus_session WHERE ${USER_WHERE};
       DELETE exam_plan WHERE ${USER_WHERE};
       DELETE pursuit WHERE ${USER_WHERE};
       DELETE project_member WHERE user = $uid
         OR project IN (SELECT VALUE meta::id(id) FROM project WHERE ${USER_WHERE});
       UPDATE project_step SET assignee = NONE WHERE assignee = $uid;
       DELETE project_step WHERE ${USER_WHERE};
       DELETE project WHERE ${USER_WHERE};
       DELETE cycle_log WHERE ${USER_WHERE};
       DELETE user_block WHERE blocker = $uid OR blocked = $uid;
       DELETE content_report WHERE reporter = $uid;
       DELETE story_view WHERE viewer = $uid
         OR story IN (SELECT VALUE meta::id(id) FROM story WHERE user = $uid);
       DELETE story WHERE user = $uid;
       DELETE device_token WHERE user = $uid;
       DELETE notification WHERE user = $uid;
       DELETE type::record('notification_prefs', $uid);
       DELETE chat_message WHERE ${USER_WHERE};
       DELETE type::record('health_snapshot', $uid);
       DELETE day_copy WHERE string::starts_with(meta::id(id), $uid + '_');
       DELETE message WHERE sender = $uid AND scope = 'dm';
       DELETE conversation_read WHERE user = $uid;
       DELETE message WHERE conversation IN
         (SELECT VALUE string::concat('circle:', meta::id(id)) FROM circle WHERE owner = $uid);
       DELETE feed_sub WHERE ${USER_WHERE};
       DELETE reader_folder WHERE ${USER_WHERE};
       DELETE item_read WHERE ${USER_WHERE};
       DELETE availability_window WHERE ${USER_WHERE};
       DELETE availability_grant WHERE ${USER_WHERE};
       LET $delHangoutUids = (SELECT VALUE string::concat('hangout-', string::slice(meta::id(id), 0, 12))
         FROM hangout WHERE organizer = $uid
           OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid));
       DELETE override WHERE uid IN $delHangoutUids;
       UPDATE hangout SET rsvps = rsvps[WHERE user != $uid] WHERE $uid IN rsvps.user;
       DELETE hangout WHERE organizer = $uid
         OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid);
       DELETE invite WHERE inviter = $uid OR invitedUserId = $uid
         OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid);
       DELETE circle_member WHERE user = $uid
         OR circle IN (SELECT VALUE meta::id(id) FROM circle WHERE owner = $uid);
       DELETE circle WHERE owner = $uid;
       DELETE type::record('subscription', $uid);
       DELETE ai_usage WHERE user = $uid;`,
      { uid: userId },
    );
    await this.friendships.purgeFor(userId);
    await this.meetups.purgeFor(userId);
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
