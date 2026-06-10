import { Global, Module } from '@nestjs/common';
import { DbService } from './db.service';
import { PurgeService } from './purge.service';
import {
  AvatarRepository,
  ProfileRepository,
} from '../profile/profile.repository';
import {
  OverrideRepository,
  ScheduleRepository,
} from '../plans/plans.repository';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from '../media/media.repository';
import {
  ExamPlanRepository,
  FocusSessionRepository,
  ReminderRepository,
  TodoRepository,
} from '../todos/todos.repository';
import {
  FriendshipRepository,
  MeetupRepository,
} from '../social/social.repository';
import { ChatMessageRepository } from '../chat/chat.repository';
import { UserRepository } from '../auth/user.repository';

const repositories = [
  ProfileRepository,
  AvatarRepository,
  ScheduleRepository,
  OverrideRepository,
  TrackedMediaRepository,
  MediaReleaseRepository,
  TodoRepository,
  ReminderRepository,
  FocusSessionRepository,
  ExamPlanRepository,
  FriendshipRepository,
  MeetupRepository,
  ChatMessageRepository,
  UserRepository,
];

/** The syren db pattern: one connection service + thin per-table repositories. */
@Global()
@Module({
  providers: [DbService, PurgeService, ...repositories],
  exports: [DbService, PurgeService, ...repositories],
})
export class DbModule {}
