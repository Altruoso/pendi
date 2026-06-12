import { Injectable } from '@nestjs/common';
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

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** Erases ALL app data for a user — called by Better Auth on account deletion. */
@Injectable()
export class PurgeService {
  constructor(
    private readonly dbService: DbService,
    private readonly profiles: ProfileRepository,
    private readonly avatars: AvatarRepository,
    private readonly schedules: ScheduleRepository,
    private readonly overrides: OverrideRepository,
    private readonly friendships: FriendshipRepository,
    private readonly meetups: MeetupRepository,
  ) {}

  async deleteAllUserData(userId: string): Promise<void> {
    await this.avatars.remove(userId).catch(() => undefined);
    await this.profiles.remove(userId);
    await this.schedules.clearByUser(userId);
    await this.dbService.getDb().query(
      `DELETE override WHERE ${USER_WHERE};
       DELETE tracked_media WHERE ${USER_WHERE};
       DELETE todo WHERE ${USER_WHERE};
       DELETE reminder WHERE ${USER_WHERE};
       DELETE focus_session WHERE ${USER_WHERE};
       DELETE exam_plan WHERE ${USER_WHERE};
       DELETE chat_message WHERE ${USER_WHERE};
       DELETE feed_sub WHERE ${USER_WHERE};
       DELETE reader_folder WHERE ${USER_WHERE};
       DELETE item_read WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    await this.friendships.purgeFor(userId);
    await this.meetups.purgeFor(userId);
    void this.overrides; // composite-id table purged above by user filter
  }
}
