import { Global, Module, type Provider } from '@nestjs/common';
import {
  AvailabilityGrantRepository,
  AvailabilityWindowRepository,
  AvatarRepository,
  ChatMessageRepository,
  CircleMembershipRepository,
  CircleRepository,
  ConversationReadRepository,
  CycleLogRepository,
  JournalRepository,
  DashboardRepository,
  DayCopyRepository,
  FeedItemRepository,
  FeedRepository,
  FeedSubscriptionRepository,
  HangoutRepository,
  InviteRepository,
  ItemReadRepository,
  ReaderFolderRepository,
  ExamPlanRepository,
  FocusSessionRepository,
  FriendshipRepository,
  HealthSnapshotRepository,
  MediaReleaseRepository,
  MeetupRepository,
  MessageRepository,
  OverrideRepository,
  ProfileRepository,
  ProjectMemberRepository,
  ProjectRepository,
  ProjectStepRepository,
  PursuitRepository,
  RhythmRepository,
  ReminderRepository,
  ScheduleRepository,
  TodoRepository,
  TrackedMediaRepository,
  UserRepository,
  DeletedUserRepository,
  UserBlockRepository,
  ContentReportRepository,
  StoryRepository,
  StoryViewRepository,
  DeviceTokenRepository,
  NotificationRepository,
  ConfigRepository,
  LlmHubRepository,
  LibraryRepository,
  MessageReactionRepository,
} from '@pendi/data';
import { DbService } from './db.service';
import { PurgeService } from './purge.service';
import { UserResolver } from './user-resolver.service';

/** Every repository whose constructor is just (handle: DbHandle). */
const simpleRepos = [
  ProfileRepository,
  DashboardRepository,
  AvatarRepository,
  DayCopyRepository,
  ScheduleRepository,
  OverrideRepository,
  TrackedMediaRepository,
  TodoRepository,
  CycleLogRepository,
  JournalRepository,
  ReminderRepository,
  FocusSessionRepository,
  ExamPlanRepository,
  PursuitRepository,
  ProjectRepository,
  ProjectStepRepository,
  ProjectMemberRepository,
  RhythmRepository,
  FriendshipRepository,
  HealthSnapshotRepository,
  MeetupRepository,
  CircleRepository,
  CircleMembershipRepository,
  InviteRepository,
  AvailabilityWindowRepository,
  AvailabilityGrantRepository,
  HangoutRepository,
  ChatMessageRepository,
  MessageRepository,
  ConversationReadRepository,
  UserRepository,
  DeletedUserRepository,
  FeedRepository,
  FeedItemRepository,
  FeedSubscriptionRepository,
  ReaderFolderRepository,
  ItemReadRepository,
  UserBlockRepository,
  ContentReportRepository,
  StoryRepository,
  StoryViewRepository,
  DeviceTokenRepository,
  NotificationRepository,
  ConfigRepository,
  LlmHubRepository,
  LibraryRepository,
  MessageReactionRepository,
] as const;

/**
 * @pendi/data repositories carry no Nest metadata, so they are provided via
 * factories keyed by the class itself — injection sites keep injecting by
 * type, unchanged. DbService implements the package's DbHandle.
 */
const repositoryProviders: Provider[] = [
  ...simpleRepos.map((Repo) => ({
    provide: Repo,
    useFactory: (db: DbService) => new Repo(db),
    inject: [DbService],
  })),
  {
    provide: MediaReleaseRepository,
    useFactory: (db: DbService, tracked: TrackedMediaRepository) =>
      new MediaReleaseRepository(db, tracked),
    inject: [DbService, TrackedMediaRepository],
  },
];

/** The syren db pattern: one connection service + thin per-table repositories. */
@Global()
@Module({
  providers: [DbService, PurgeService, UserResolver, ...repositoryProviders],
  exports: [
    DbService,
    PurgeService,
    UserResolver,
    ...simpleRepos,
    MediaReleaseRepository,
  ],
})
export class DbModule {}
